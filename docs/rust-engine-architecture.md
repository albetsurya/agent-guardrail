# AgentGuardrail Rust Engine — Technical Architecture

**Status:** Step 7 implementation and four-target CI validation complete; npm 0.1.4 publication pending  
**Repository:** Existing `albetsurya/agent-guardrail` monorepo  
**Deployment:** Hybrid (Rust library + NAPI-RS Node binding)  
**UI:** Existing TypeScript CLI  
**Persistence:** Existing TypeScript filesystem store

## 1. Architecture boundary

The Rust engine is a pure policy evaluation component. The existing TypeScript Core remains the application orchestrator and owner of persisted project state.

```text
AI coding host
  |                         |
Existing CLI             Existing MCP server
  |                         |
  +---- TypeScript Core ---+
               |
       PolicyEnginePort
               |
       NAPI-RS adapter
               |
       Rust policy engine
               |
       structured decision
               |
       TypeScript Core
         /          \
filesystem state   human approval workflow
.agentguardrail/
```

The engine does not own filesystem access, approval persistence, audit history, CLI presentation, MCP protocol handling, or execution of external actions.

## 2. Monorepo layout

Current layout:

```text
agent-guardrail/
├── packages/
│   ├── core/                 # Existing TS domain and application services
│   ├── cli/                  # Existing agent-guard CLI
│   ├── mcp-server/           # Existing MCP adapter
│   ├── native/               # Public NAPI platform selector and TypeScript types
│   ├── native-linux-x64-gnu/ # Linux x64 GNU binary package
│   ├── native-darwin-x64/    # macOS Intel binary package
│   ├── native-darwin-arm64/  # macOS Apple Silicon binary package
│   └── native-win32-x64-msvc/ # Windows x64 MSVC binary package
├── rust/
│   ├── Cargo.toml            # Cargo workspace
│   ├── crates/
│   │   ├── ag-domain/        # Versioned request/response contracts
│   │   └── ag-policy/        # Pure deterministic policy rules
│   └── bindings/
│       └── node/             # NAPI-RS binding crate
├── docs/
└── .github/workflows/
```

The `packages/native` selector and four `packages/native-*` binary packages are included in pnpm workspaces. The Rust workspace is managed by Cargo independently. `pnpm native:build` compiles for the current runner and writes the `.node` artifact only into its matching platform package. Core depends on the selector; do not copy or reuse a binary across platforms. Do not duplicate the existing CLI or MCP server in Rust.

## 3. Crate responsibilities

### `ag-domain`
- Versioned domain DTOs.
- Enumerations for operation kinds and outcomes.
- Stable reason-code definitions.
- Strict input validation and contract version checks.

### `ag-policy`
- Pure policy evaluation functions over `ag-domain` DTOs.
- Approved-scope proposal gating and pending-proposal application checks.
- Approval-attestation consistency checks (not human identity authentication).
- Expected scope revision consistency checks.
- Fail-closed handling for unsupported versions and missing action classification.
- Deterministic outcomes, reason codes, and explanation keys.

### `bindings/node`
- Small NAPI-RS boundary.
- Convert JS input to validated Rust DTOs.
- Convert evaluator errors/results to stable Node results.
- Catch Rust errors; never unwind/panic across the native boundary.

### `packages/native`
- JS package entrypoint and TypeScript declarations.
- Load the platform-specific native binary.
- Expose a small, versioned API to TypeScript Core.

### Existing TypeScript packages
- `core`: load canonical state under the write lock, normalize policy requests, call the native adapter, validate the response binding, and remain the only owner of approval workflow and persistence.
- `cli`: render results and provide JSON output.
- `mcp-server`: expose the same Core operation through existing MCP tools.

## 4. Data flow

1. TypeScript Core loads validated state from `.agentguardrail/` while holding the same write lock used for the protected mutation.
2. Core constructs a versioned, normalized policy request.
3. The native adapter passes the request to Rust.
4. Rust validates the contract and evaluates policy without I/O.
5. Rust returns a structured decision.
6. TypeScript Core maps the result to existing domain errors or workflow responses.
7. The TypeScript service verifies the response contract, policy version, scope version, and proposal ID against the request. Only then does it perform the approved state mutation and write canonical files.

## 5. Contract

Use a versioned JSON-compatible contract. The initial NAPI surface may accept and return JSON strings to minimize cross-language shape ambiguity; benchmark before optimizing to direct NAPI objects.

Minimum request fields:
- `contract_version`
- `operation`
- `scope_status`
- `scope_version`
- relevant proposal and expected revision
- structured proposed delta
- approval attestation context when the operation requires it

Minimum response fields:
- `contract_version`
- `policy_version`
- `outcome`
- `reason_code`
- `explanation_key`
- `approval_required`
- relevant scope/proposal revision references

Do not place timestamps or random IDs in the pure decision output. The TypeScript layer may attach operational metadata when persisting an event.

## 6. Determinism and trust

- No clock, filesystem, network, environment-variable, or random-number access in the policy crate.
- Same normalized request and policy version produce the same decision.
- The evaluator validates declared structured context; it does not infer the truth of natural-language claims.
- The evaluator cannot prove that an approval attestation originated from a human. The Core constructs the consistency DTO only after its process-owned TTY approval flow; this remains a local workflow boundary, not cryptographic identity proof.
- `ALLOW` means policy checks passed; it does not imply execution or external enforcement.
- Strong execution control still depends on host-native hooks, permissions, or OS sandboxing.

## 7. Storage and transaction ownership

The canonical store remains JSON/Markdown under `.agentguardrail/`. Rust must not add SQLite, another database, or a parallel state directory.

The TypeScript Core remains responsible for locking, revisions, backups, atomic file writes, and multi-file state transitions. The existing scope approval path writes both proposal and scope files under a write lock but does not provide a true multi-file transaction; address this as a separate storage consistency improvement with failure-injection tests. Do not imply that a lock alone makes multiple file writes atomic.

## 8. NAPI-RS packaging

- Publish platform binary packages first, then `@agent-guardrail/native`, then `@agent-guardrail/core` (and CLI/MCP packages) at the same version. Consumers must not receive a selector version before all referenced optional packages exist.
- Build and test supported targets in CI before publishing.
- Start with the repository's existing Node.js 22 baseline.
- Define the initial support matrix explicitly (Linux GNU x64, macOS x64/arm64, Windows x64); add other targets only when CI and release artifacts exist.
- If the native binary is unavailable, return an actionable `NATIVE_ENGINE_UNAVAILABLE` error. Do not silently claim that Rust evaluation occurred or silently fall back to a different implementation.
- Keep the public Core/CLI/MCP contracts independent of NAPI-specific details.
- **Packaging limitation:** `pnpm native:build` stages the current host's loader and `.node` binary under `packages/core/dist/native`; the release pack check verifies both files are present in the Core tarball. This makes a tarball host-target-specific, not portable across operating systems/architectures. The private `@agent-guardrail/native` workspace package is not a public platform selector, and Core does not yet resolve platform-specific optional dependencies. Before a cross-platform public release, publish platform-specific optional native packages (or an equivalent supported install mechanism) and validate each target's install/load path.

## 9. Testing strategy

Rust:
- `cargo fmt --check`
- `cargo clippy --workspace --all-targets -- -D warnings`
- `cargo test --workspace`
- property and adversarial tests for state transitions and malformed inputs.

Cross-language:
- Golden JSON fixtures consumed by Rust and TypeScript tests.
- NAPI load and invocation smoke tests on each supported OS/architecture.
- Contract version and error mapping tests.
- Existing Core, CLI, MCP stdio, and release verification tests.

Performance:
- Establish a reproducible baseline before setting latency claims.
- Benchmark pure evaluation separately from NAPI call overhead.
- Do not claim Rust is faster without comparable, published methodology.

## 10. CI and release

The CI pipeline includes:
- Rust stable toolchain setup.
- Cargo fmt, clippy, and test checks.
- NAPI native library build and policy smoke tests on Ubuntu, Windows, and a separate macOS Intel/Apple Silicon matrix triggered by pull requests, pushes, manual dispatch, and schedule.
- Existing Node.js 22, pnpm, TypeScript checks, and package tests.
- Native package smoke tests before release.
- Platform artifacts and checksums in release bundles.

The first Core integration is limited to scope proposal creation and approved scope-change application. Generic tool/action evaluation still fails closed because the v1 request does not carry structured action classification. `ALLOW` is policy clearance only, never proof of human identity, state persistence, or external execution. Do not publish native packages until all supported platform artifacts are built and tested.


## 11. Release-candidate verification status

- Linux x64 GNU: native build, NAPI smoke, and release tarball checks passed on the latest full validation run.
- Windows x64 MSVC: native build, NAPI smoke, and test suite passed; tar-based release pack verification is intentionally skipped on Windows.
- macOS x64 and arm64: Rust formatting, Clippy, Rust tests, workspace checks, NAPI smoke tests, and release tarball verification passed in the macOS matrix.
- All four declared native targets have successful matching CI runs. The Windows job skips tar-based release verification; its native build, smoke test, and test suite passed.
- The package manifests are versioned 0.1.4 because the published MCP server already has a 0.1.3 release. Registry installation remains unverified until the ordered 0.1.4 publication and a clean consumer-install smoke test.
