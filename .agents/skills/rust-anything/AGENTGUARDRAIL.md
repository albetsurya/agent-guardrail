# AgentGuardrail Rust Anything integration

This repository vendors the upstream Rust Anything agent skill as an optional engineering aid. It is not an instruction to migrate the AgentGuardrail application wholesale.

## Project-specific boundary

The approved architecture in `docs/rust-engine-architecture.md` takes precedence over generic migration examples:

- Keep the existing TypeScript Core as the application orchestrator and source of truth.
- Rust is only the deterministic, pure policy-evaluation subsystem.
- Use NAPI-RS for the Node.js boundary; do not introduce a second CLI, web dashboard, or a Rust-owned application entry point.
- Do not move project state, filesystem persistence, human approval, audit persistence, CLI orchestration, or MCP orchestration into Rust.
- Rust evaluator crates must not access the filesystem, network, clock, environment, or randomness.
- Keep the native boundary versioned and structured. Use shared golden JSON fixtures to compare Rust and TypeScript behavior.
- A Rust `ALLOW` result means policy checks passed; it does not mean an action was executed or externally enforced.
- Do not infer natural-language meaning or treat a TypeScript `user_confirmed` flag as cryptographic proof of human identity.
- Missing native bindings must fail explicitly with `NATIVE_ENGINE_UNAVAILABLE`; never silently fall back to a different policy implementation.
- Do not run Rust Anything's recording against production data, live services, or the user's real project state. Use isolated fixtures and test data only.
- Do not run `rust-anything go`, `app front-door`, `app wire`, `app lift`, or any whole-application migration workflow for this project.
- Do not run `enable` to rewrite existing TypeScript call sites without an explicit, reviewed implementation plan and approval.

## Allowed use

Use upstream guidance selectively for Rust/NAPI-RS interoperability, behavior characterization, deterministic test cases, profiling methodology, and validation gates. Before using a Rust Anything command, explain what it reads, writes, executes, and whether it runs original application code. Prefer read-only analysis first.

## Approval and evidence

- The human-approved Rust PRD, architecture, ADRs, and current MVP scope remain authoritative.
- Stop and ask for approval before changing scope, changing public TypeScript behavior, or introducing a new dependency/unsafe code.
- Never report a gate, build, benchmark, or test as passing unless it was actually run and its output was inspected.
- Treat upstream-generated scaffolds as proposals; review every generated file before accepting it.
