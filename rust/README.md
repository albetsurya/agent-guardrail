# Rust policy engine workspace

This workspace is an adjunct to the existing TypeScript monorepo. It does not replace the TypeScript Core, CLI, MCP server, or `.agentguardrail/` store.

## Current phase

M1 introduced `ag-domain`: versioned JSON DTOs, stable reason-code identifiers, and bounded structural validation. M2 adds `ag-policy`, a pure evaluator for scope proposal and approval preconditions. M3 adds a NAPI-RS binding crate at `bindings/node`, a platform binary loader, and a typed TypeScript Core adapter. Existing application services do not yet route production decisions through the adapter.

## Workspace

- `crates/ag-domain`: I/O-free request/response contracts and input validation.
- `crates/ag-policy`: deterministic scope/proposal evaluator depending on `ag-domain`.
- `bindings/node`: NAPI-RS JSON-string boundary exposing `evaluatePolicy` and `nativeEngineInfo` (native binding MSRV: Rust 1.77; pure domain/policy crates retain workspace MSRV 1.75).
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
cargo clippy --manifest-path rust/Cargo.toml --workspace --all-targets -- -D warnings
cargo test --manifest-path rust/Cargo.toml --workspace
cargo build --manifest-path rust/bindings/node/Cargo.toml --release
pnpm build
pnpm native:smoke
```

The CI workflow runs Rust formatting, Clippy, tests, NAPI native-library build, TypeScript checks, and the native smoke test on Ubuntu, macOS, and Windows.

- [M1/M2 baseline CI run #208](https://github.com/albetsurya/agent-guardrail/actions/runs/46785224290) passed at commit `d1978dc`. It predates the NAPI binding branch and does not verify M3.
- [M3 binding build run #229](https://github.com/albetsurya/agent-guardrail/actions/runs/46786297325) verified the native binding build across Linux, macOS, and Windows, but predates the final TypeScript adapter/loader and smoke-test additions.
- [M3 integration CI run #274](https://github.com/albetsurya/agent-guardrail/actions/runs/46789194486) passed all three OS jobs at commit `3935faed18873a867cfd6269ac90f28b915dd054`, including the Rust checks, TypeScript repository checks, native build, and native smoke test.

This CI result verifies the branch state at the cited commit. It does not mean the Rust adapter is wired into the production scope-change application service; that integration requires its own security and compatibility review.
