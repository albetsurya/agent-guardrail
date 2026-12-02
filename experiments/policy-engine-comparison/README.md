# Policy Engine Comparison Spike

**Status:** Experimental, isolated from the production Rust workspace.  
**Purpose:** Compare Cedar embedded in Rust with OPA/Rego compiled to Wasm and evaluated in Rust using the same small authorization corpus.

This is a technology spike, not production authorization code. It does not implement identity authentication, delegation token validation, human approval, canonical request hashing, policy distribution, or Gateway enforcement.

## Requirements

- Rust stable and Cargo.
- OPA CLI 1.x available as `opa`.
- Network access on first Cargo build to download dependencies.

## Run

From this directory:

```sh
mkdir -p build
opa build -t wasm -e agentguardrail/authz/decision -o build/agentguardrail.tar.gz policies/agentguardrail.rego
tar -xzf build/agentguardrail.tar.gz -C build
cargo run --release -- build/policy.wasm
```

OPA bundles normally place the Wasm module at `policy.wasm`; if the installed OPA version extracts it under a different path, pass that path as the first argument to the binary.

## Shared request contract

The canonical OPA-shaped request is versioned in `schemas/authorization-request.v1.schema.json`. It requires:
- a principal with `type = "agent"` and a non-empty `id`;
- an action object with a non-empty `id`;
- a resource object with a non-empty `id`;
- a non-empty `tenant`;
- no undeclared fields at the request or nested-object level.

`schemas/cedar-schema.json` expresses the corresponding Cedar entity types, action applicability, and required tenant context. Both schemas are fixtures for the same v1 contract; they are not yet wired into the runner's runtime validation path. The next implementation step is to validate requests against both representations and test malformed inputs before treating the schema comparison as complete.

The runner evaluates the same five valid policy cases in both engines:
1. registered agent and target resource -> ALLOW;
2. unknown agent -> DENY;
3. agent matching both a permit and an explicit forbid -> DENY;
4. wrong target resource -> DENY;
5. wrong action -> DENY.

The process exits non-zero if either engine disagrees with the expected outcome or with the other engine.

## What this spike can and cannot establish

It can compare:
- basic policy expressiveness for principal/action/resource;
- default-deny and explicit-deny-overrides-permit behavior;
- action and resource matching;
- Rust embedding and developer ergonomics;
- coarse end-to-end evaluation latency in a later benchmark harness.

It cannot yet establish:
- parity for delegated human authority or attribute-rich context;
- schema-validation quality under equivalent schemas;
- production performance or memory overhead;
- policy update, signing, rollback, or revocation behavior;
- approval transaction security or exactly-once execution.

The runner loads the Wasmtime engine, module, store, and OPA policy once, then reuses that policy instance across all five cases. This avoids repeating module initialization for every decision, but the current harness is still **not a valid performance benchmark**. A later benchmark must separate cold-start from warm evaluation, use repeated samples, and measure memory and binary size.

## Security and interpretation notes

- A Cedar or OPA ALLOW is only a policy decision. It does not prove approval, execution, or an external side effect.
- Inputs in this fixture are trusted test data. Production identity must be derived at the Gateway boundary.
- The fixture deliberately excludes human approval. Approval remains a separate transaction and trusted authority.
- Do not add this experiment crate to the production Cargo workspace or NAPI binding until the architecture decision is accepted.

## Initial hypothesis

Cedar may offer a more direct fit for a Rust-first authorization PDP because its PARC model, schema validation, and Rust authorizer are first-class. OPA remains relevant if Rego's general-purpose policy model, Wasm portability, and policy-management ecosystem justify the additional runtime and integration surface. The spike must provide evidence before selecting either.
