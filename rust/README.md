# Rust policy engine workspace

This workspace is an adjunct to the existing TypeScript monorepo. It does not replace the TypeScript Core, CLI, MCP server, or `.agentguardrail/` store.

## Current phase

M1 introduced `ag-domain`; M2 added `ag-policy`; M3 added the NAPI-RS binding and typed TypeScript adapter. Step 5 wires the Rust evaluator into Core scope proposal creation and approved scope-change application. TypeScript remains the authority for terminal approval and persistence.

## Workspace

- `crates/ag-domain`: I/O-free request/response contracts and input validation.
- `crates/ag-policy`: deterministic scope/proposal evaluator depending on `ag-domain`.
- `bindings/node`: NAPI-RS JSON-string boundary for the policy evaluator.
- `packages/native`: platform loader for the compiled NAPI module; missing binaries fail closed.
- `packages/core/src/native-policy-engine.ts`: strict, versioned TypeScript adapter used by the Core alignment service.

## Contract boundary

The TypeScript Core constructs normalized requests from canonical application state. The Rust domain crate validates contract/policy versions, required revision context, identifiers, and bounded delta payloads. Natural-language interpretation remains outside Rust.

An `ApprovalAttestation` is only declared application-level workflow context. It is not cryptographic proof of a human identity or interactive session. Authorization, human approval, and persistence remain owned by TypeScript.

The evaluator's `ALLOW` result means only that declared structured context passed policy checks; it does not mean that an action was executed or externally enforced. Generic action evaluation currently fails closed because v1 does not yet carry structured action classification.

## Integration and trust boundary

Core loads the current scope/proposal under its write lock, builds a normalized request, and invokes Rust. For approved changes, Core first obtains its process-owned TTY confirmation, then constructs the consistency-only `ApprovalAttestation` internally and asks Rust to evaluate the exact proposal/scope revisions. Core checks the response versions, outcome, scope version, and proposal ID before it persists anything.

The attestation is not cryptographic proof of human identity. `ALLOW` means only that policy checks passed; it is not proof that a file write completed or that an external tool action executed. Native loading and evaluation errors fail closed; there is no JavaScript policy fallback. Generic action evaluation remains unavailable until structured action classification is part of a versioned contract.

## Build the native addon

Build for the current host platform after installing the Rust toolchain and workspace dependencies:

```sh
pnpm native:build
pnpm build
pnpm native:smoke
```

The `.node` binary is platform/architecture-specific. Build and package it separately for each supported target; never distribute a Linux-built Core artifact as a Windows or macOS native package. Core fails closed when its matching native addon is unavailable.

## Local verification

From the repository root:

```sh
cargo fmt --manifest-path rust/Cargo.toml --all -- --check
cargo test --manifest-path rust/Cargo.toml --workspace
cargo build --manifest-path rust/bindings/node/Cargo.toml --release
pnpm native:smoke
```

The CI workflow runs formatting, Clippy, and tests on Ubuntu, macOS, and Windows. M1 domain foundation and the full repository checks passed in [GitHub Actions run](https://github.com/albetsurya/agent-guardrail/actions/runs/46782913246) at code commit `5068deb`. That run predates M2 and does not verify the new `ag-policy` crate. The native integration smoke test verifies `ALLOW`, missing-approval `REQUIRE_APPROVAL`, stale proposal revision denial, and stale scope revision denial through the compiled NAPI module. The Core integration suite additionally verifies that policy denial or a mismatched response prevents canonical state mutation.
