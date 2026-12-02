# Rust policy engine workspace

This workspace is an adjunct to the existing TypeScript monorepo. It does not replace the TypeScript Core, CLI, MCP server, or `.agentguardrail/` store.

## Current phase

M1 introduces only `ag-domain`: versioned JSON DTOs, stable reason-code identifiers, and bounded structural validation. It does not contain policy evaluation, Node bindings, persistence, or an executable.

## Workspace

- `crates/ag-domain`: I/O-free request/response contracts and input validation.
- Future M2: `crates/ag-policy`, a deterministic evaluator depending on `ag-domain`.
- Future M3: NAPI-RS binding and the existing TypeScript Core adapter.

## Contract boundary

The TypeScript Core constructs normalized requests from canonical application state. The Rust domain crate validates contract/policy versions, required revision context, identifiers, and bounded delta payloads. Natural-language interpretation remains outside Rust.

An `ApprovalAttestation` is only declared application-level workflow context. It is not cryptographic proof of a human identity or interactive session. Authorization, human approval, and persistence remain owned by TypeScript.

A future evaluator's `ALLOW` result will mean only that policy checks passed; it will not mean that an action was executed or externally enforced.

## Local verification

From the repository root:

```sh
cargo fmt --manifest-path rust/Cargo.toml --all -- --check
cargo test --manifest-path rust/Cargo.toml --workspace
```

The CI workflow runs formatting, Clippy, and tests on Ubuntu, macOS, and Windows. M1 domain foundation and the full repository checks passed in [GitHub Actions run](https://github.com/albetsurya/agent-guardrail/actions/runs/46782913246) at code commit `5068deb`. The crate's 17 unit tests passed on all three operating systems, along with TypeScript lint, typecheck, integration tests, and builds. Release packaging verification runs on Ubuntu in this workflow.
