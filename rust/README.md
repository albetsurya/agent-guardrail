# Rust policy engine workspace

This workspace is an adjunct to the existing TypeScript monorepo. It does not replace the TypeScript Core, CLI, MCP server, or `.agentguardrail/` store.

## Current phase

M1 introduced `ag-domain`: versioned JSON DTOs, stable reason-code identifiers, and bounded structural validation. M2 adds `ag-policy`, a pure evaluator for scope proposal and approval preconditions. Node bindings, persistence, and an executable remain out of scope at this phase.

## Workspace

- `crates/ag-domain`: I/O-free request/response contracts and input validation.
- `crates/ag-policy`: deterministic scope/proposal evaluator depending on `ag-domain`.
- Future M3: NAPI-RS binding and the existing TypeScript Core adapter.

## Contract boundary

The TypeScript Core constructs normalized requests from canonical application state. The Rust domain crate validates contract/policy versions, required revision context, identifiers, and bounded delta payloads. Natural-language interpretation remains outside Rust.

An `ApprovalAttestation` is only declared application-level workflow context. It is not cryptographic proof of a human identity or interactive session. Authorization, human approval, and persistence remain owned by TypeScript.

The evaluator's `ALLOW` result means only that declared structured context passed policy checks; it does not mean that an action was executed or externally enforced. Generic action evaluation currently fails closed because v1 does not yet carry structured action classification.

## Local verification

From the repository root:

```sh
cargo fmt --manifest-path rust/Cargo.toml --all -- --check
cargo test --manifest-path rust/Cargo.toml --workspace
```

The CI workflow runs formatting, Clippy, and tests on Ubuntu, macOS, and Windows. M1 domain foundation and the full repository checks passed in [GitHub Actions run](https://github.com/albetsurya/agent-guardrail/actions/runs/46782913246) at code commit `5068deb`. That run predates M2 and does not verify the new `ag-policy` crate. M2 currently adds 17 evaluator unit tests; rerun the workflow on the M2 commit before treating those tests as verified.
