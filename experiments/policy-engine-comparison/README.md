# Policy Engine Comparison Spike

**Status:** Experimental, isolated from the production Rust workspace.  
**Purpose:** Compare Cedar embedded in Rust with OPA/Rego compiled to Wasm and evaluated in Rust using a shared authorization-request corpus.

This is a technology spike, not production authorization code. It does not implement identity authentication, cryptographic delegation-grant validation, human approval, canonical request hashing, policy distribution, or Gateway enforcement.

## Requirements

- Rust stable and Cargo.
- OPA CLI 1.x available as `opa`.
- Network access on first Cargo build to download dependencies.

## Run

From this directory:

```sh
mkdir -p build
opa build -t wasm \
  -e agentguardrail/authz/decision \
  -e agentguardrail/authz/undefined_probe \
  -o build/agentguardrail.tar.gz policies/agentguardrail.rego
tar -xzf build/agentguardrail.tar.gz -C build
cargo run --release -- build/policy.wasm
```

The second entrypoint is required for the undefined-result adversarial probe. The CI workflow uses the same two-entrypoint build.

## Request validation model

Both engine adapters first validate the same request against `schemas/authorization-request.v1.schema.json` using JSON Schema Draft 2020-12. Invalid requests produce `INVALID` before policy evaluation; they are not silently converted to ordinary `DENY`.

The Cedar path additionally parses `schemas/cedar-schema.json` and supplies that schema to `Context::from_json_value` and `Request::new`. This exercises Cedar's native action/context/request schema checks. The OPA policy contains defensive type and required-field guards as a second line of defense. OPA's `opa check --strict` remains static Rego validation, not request-time schema validation.

The shared corpus covers eight policy outcomes and seven malformed-request cases, including a cross-tenant default-deny case plus missing/invalid delegation data and nested delegation. The sample permit rules explicitly require tenant `org-demo`; this is a fixture parity check, not a complete tenant-isolation architecture. Additional adversarial probes verify that Cedar rejects a wrong-typed context attribute and an entity attribute absent from its schema, and that an undefined OPA entrypoint is surfaced as an error/non-decision rather than converted into `DENY`. The process exits non-zero if either engine disagrees with the expected result or with the other engine, or if either malformed-data probe is unexpectedly accepted.

## Delegation fixture: deliberately limited

The delegation cases are **shape and policy-fixture parity tests only**. The fixture permits the literal subject ID `alice` and denies `bob` for the sample agent/action/resource. It does not look up an independent human permission set, authenticate the subject, verify a signed grant, establish an issuer/audience/tenant binding, or prove the grant has not expired or been revoked. Therefore it does **not** demonstrate a production-grade intersection-of-authority implementation, even though the sample agent is separately constrained by the same permit rule.

The request schema rejects a missing subject, a non-human subject type, extra delegation fields, and nested delegation. Production one-hop delegation semantics still require a trusted grant issuer and verifier, with explicit scope, expiry, audience, revocation/version, and replay rules as defined in the proposed authorization model.

## What this spike can and cannot establish

It can compare:
- basic policy expressiveness for principal/action/resource;
- default-deny and explicit-deny-overrides-permit behavior;
- shared request-contract validation and Cedar-native schema checks;
- defensive handling of malformed input and the narrow delegation fixture;
- Rust embedding and developer ergonomics.

It cannot yet establish:
- cryptographic validation of delegation grants, delegation revocation, or a real agent/subject authority intersection;
- production performance or memory overhead;
- policy update, signing, rollback, or revocation behavior;
- approval transaction security or exactly-once execution.

The runner loads the Wasmtime engine, module, store, and OPA policy once, then reuses that policy instance across all cases. The opt-in warm benchmark below is an initial diagnostic harness, not a complete performance benchmark. Cold-start, memory, binary-size, isolated schema-validation, policy-only, and larger-scale workload measurements remain outstanding.

## Security and interpretation notes

- A Cedar or OPA `ALLOW` is only a policy decision. It does not prove approval, execution, or an external side effect.
- The supplied delegation subject ID is untrusted fixture input, not authenticated identity or proof that a grant exists.
- The shared JSON Schema is the request-envelope contract; Cedar's schema additionally validates Cedar action applicability and context types. These are complementary layers, not identical schema languages.
- The fixture deliberately excludes human approval. Approval remains a separate transaction and trusted authority.
- Do not add this experiment crate to the production Cargo workspace or NAPI binding until the architecture decision is accepted.

## Initial hypothesis

Cedar may offer a more direct fit for a Rust-first authorization PDP because its PARC model, schema validation, and Rust authorizer are first-class. OPA remains relevant if Rego's general-purpose policy model, Wasm portability, and policy-management ecosystem justify the additional runtime and integration surface. The spike must provide evidence before selecting either.


## Latest correctness and CI validation

The latest comparison and repository CI runs completed successfully on commit
`263021db848453b4ef0c62ed5f61e2dd416be86f`:

- [Policy Engine Comparison Spike #101](https://github.com/albetsurya/agent-guardrail/actions/runs/46819337566) — passed.
- [Policy Engine Comparison Spike #100](https://github.com/albetsurya/agent-guardrail/actions/runs/46819331514) — passed.
- [Repository CI #46819337573](https://github.com/albetsurya/agent-guardrail/actions/runs/46819337573) — Ubuntu, Windows, and macOS passed.
- [Repository CI #46819331513](https://github.com/albetsurya/agent-guardrail/actions/runs/46819331513) — Ubuntu, Windows, and macOS passed.
- All 15 shared comparison cases passed: eight policy outcomes and seven malformed-request cases.
- Cedar rejected the malformed context and entity probes.
- The undefined OPA entrypoint was rejected as a non-decision.
- Rust formatting, Rego validation, and OPA bundle build passed.

The correctness result establishes parity only for this synthetic fixture corpus. It does
not select Cedar or OPA-Wasm, establish production performance, authenticate delegation,
or prove Gateway enforcement. The warm benchmark was not enabled in these runs; no
benchmark results or performance conclusions exist yet. The next evidence gate is a
larger, versioned workload corpus and a reproducible controlled benchmark.

## Warm benchmark runner

After the correctness run, execute the opt-in warm benchmark from this directory:

```sh
cargo run --release -- build/policy.wasm --benchmark \
  --iterations 100000 --repetitions 10
```

The runner rechecks the complete correctness corpus before timing, warms each valid
case, reuses the initialized Cedar and OPA-Wasm instances, and alternates engine order
between repetitions. It measures shared JSON Schema validation alone, policy-only
evaluation for each engine, and end-to-end adapter calls. It writes raw batch-duration
samples and summary statistics to `build/benchmark-results.json`.

**Interpretation limits:** this first harness measures shared JSON Schema validation,
engine evaluation without that shared validator, and end-to-end adapter calls as
separate batch timings. The Cedar policy-only path still performs Cedar-native
Context/Request schema checks; the OPA path still executes its Rego defensive guards.
These engine-native checks are not semantically identical. It does not yet measure
cold initialization, generate large policy/entity workloads, or produce per-request
latency distributions. Its
p50/p95/p99 values describe the distribution of batch durations, not individual
request latency. Invalid request fixtures are rechecked by the correctness gate but
are not benchmarked as policy evaluations. Results are diagnostic only and must not
be presented as production capacity claims or used alone to select an engine.


## Reproducible CI benchmark trigger

The normal pull-request and push checks run correctness validation only. To run the warm
benchmark without relying on the GitHub Actions UI, a one-shot push trigger is supported
on `experiment/policy-engine-comparison`: the workflow runs the benchmark only when the
push commit message contains `[run-policy-benchmark]`. The marker is deliberately
required so ordinary documentation or code pushes do not incur benchmark cost.
The benchmark parameters remain 100,000 evaluations per sample and 10 repetitions
unless changed in the workflow dispatch inputs.
