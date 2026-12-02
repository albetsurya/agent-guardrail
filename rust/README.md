# Rust policy engine workspace

This workspace is an adjunct to the existing TypeScript monorepo. It does not replace the TypeScript Core, CLI, MCP server, or `.agentguardrail/` store.

## Current phase

M1 introduced `ag-domain`: versioned JSON DTOs, stable reason-code identifiers, and bounded structural validation. M2 adds `ag-policy`, a pure evaluator for scope proposal and approval preconditions. M3 adds a NAPI-RS binding crate at `bindings/node`, a platform binary loader, and a typed TypeScript Core adapter. Existing application services do not yet route production decisions through the adapter.

## Workspace

- `crates/ag-domain`: I/O-free request/response contracts and input validation.
- `crates/ag-policy`: deterministic scope/proposal evaluator depending on `ag-domain`.
- `bindings/node`: NAPI-RS JSON-string boundary exposing `evaluate_policy` and `native_engine_info` (native binding MSRV: Rust 1.77; pure domain/policy crates retain workspace MSRV 1.75).
- `packages/native`: platform binary loader and build script; fails closed if the compiled binary is absent.
- `packages/core/src/native-policy-engine.ts`: typed adapter and `PolicyEnginePort`; it is available for integration but is not yet the default evaluator for existing services.

## Contract boundary

The TypeScript Core constructs normalized requests from canonical application state. The Rust domain crate validates contract/policy versions, required revision context, identifiers, and bounded delta payloads. Natural-language interpretation remains outside Rust.

An `ApprovalAttestation` is only declared application-level workflow context. It is not cryptographic proof of a human identity or interactive session. Authorization, human approval, and persistence remain owned by TypeScript.

The evaluator's `ALLOW` result means only that declared structured context passed policy checks; it does not mean that an action was executed or externally enforced. Generic action evaluation currently fails closed because v1 does not yet carry structured action classification.

## Local verification

From the repository root:

```sh
cargo fmt --manifest-path rust/Cargo.toml --all -- --check
cargo test --manifest-path rust/Cargo.toml --workspace
cargo build --manifest-path rust/bindings/node/Cargo.toml --release
```

The CI workflow runs formatting, Clippy, tests, and the NAPI native-library build on Ubuntu, macOS, and Windows. M2 and the existing TypeScript repository checks passed in [GitHub Actions run #208](https://github.com/albetsurya/agent-guardrail/actions/runs/46785224290) at commit `d1978dc`. That run predates the NAPI binding branch and does not verify M3. M3 binding, adapter, native binary smoke tests, and the existing repository checks are verified by [GitHub Actions run #229](https://github.com/albetsurya/agent-guardrail/actions/runs/46786297325). The latest adapter changes are pending a fresh CI run. The adapter is not yet wired into the scope-change application service; that integration needs its own security and compatibility review.
