# Policy Engine Comparison Spike

**Status:** Experimental, isolated from the production Rust workspace.  
**Purpose:** Compare Cedar embedded in Rust with OPA/Rego compiled to Wasm and evaluated in Rust using a shared authorization-request corpus.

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

## Request validation model

Both engine adapters first validate the same request against `schemas/authorization-request.v1.schema.json` using JSON Schema Draft 2020-12. Invalid requests produce `INVALID` before policy evaluation; they are not silently converted to ordinary `DENY`.

The Cedar path additionally parses `schemas/cedar-schema.json` and supplies that schema to `Context::from_json_value` and `Request::new`. This exercises Cedar's native action/context/request schema checks. The OPA policy contains defensive type and required-field guards as a second line of defense. OPA's `opa check --strict` remains static Rego validation, not request-time schema validation.

The corpus covers seven valid policy cases (including one-hop delegation where the agent and delegated human must both be authorized) and five malformed-request cases (missing action id, wrong principal type, unexpected top-level field, missing tenant, and invalid delegation subject type). Additional adversarial probes verify that Cedar rejects a wrong-typed context attribute and an entity attribute absent from its schema, and that an undefined OPA entrypoint is surfaced as an error/non-decision rather than converted into DENY. Delegation cases compare an authorized agent acting for an authorized human subject (ALLOW) with the same agent acting for a subject without matching authority (DENY). The process exits non-zero if either engine disagrees with the expected result or with the other engine, or if either malformed-data probe is unexpectedly accepted.

## What this spike can and cannot establish

It can compare:
- basic policy expressiveness for principal/action/resource;
- default-deny and explicit-deny-overrides-permit behavior;
- shared request-contract validation and Cedar-native schema checks;
- defensive handling of malformed input;
- Rust embedding and developer ergonomics.

It cannot yet establish:
- cryptographic validation of delegation grants, delegation revocation, or attribute-rich context;
- production performance or memory overhead;
- policy update, signing, rollback, or revocation behavior;
- approval transaction security or exactly-once execution.

The runner loads the Wasmtime engine, module, store, and OPA policy once, then reuses that policy instance across all cases. This is not a performance benchmark. A later benchmark must separate cold-start from warm evaluation, use repeated samples, and measure memory and binary size.

## Security and interpretation notes

- A Cedar or OPA ALLOW is only a policy decision. It does not prove approval, execution, or an external side effect.
- Delegation in this fixture is a one-hop authorization-context shape only. The supplied subject ID is not authenticated and does not prove that a grant exists; production must verify an authenticated, scoped, expiring delegation grant at the Gateway boundary.
- The shared JSON Schema is the request-envelope contract; Cedar's schema additionally validates Cedar action applicability and context types. These are complementary layers, not identical schema languages.
- The fixture deliberately excludes human approval. Approval remains a separate transaction and trusted authority.
- Do not add this experiment crate to the production Cargo workspace or NAPI binding until the architecture decision is accepted.

## Initial hypothesis

Cedar may offer a more direct fit for a Rust-first authorization PDP because its PARC model, schema validation, and Rust authorizer are first-class. OPA remains relevant if Rego's general-purpose policy model, Wasm portability, and policy-management ecosystem justify the additional runtime and integration surface. The spike must provide evidence before selecting either.
