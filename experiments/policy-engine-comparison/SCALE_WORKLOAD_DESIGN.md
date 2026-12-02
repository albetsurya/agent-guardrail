# Deterministic Policy-Scale Workload Design

**Status:** Generator and correctness gate implemented; 21 scale decisions passed in CI on 2026-12-02. Opt-in scale benchmark has been added but has not yet been executed.  
**Purpose:** Define a semantically equivalent policy-size experiment for Cedar and OPA-Wasm before adding generated workloads to the harness.

## 1. What the experiment measures

Compare warm authorization evaluation as the number of independent permit rules increases:

| Workload | Permit rules | Expected interpretation |
|---|---:|---|
| small | 10 | Small policy set |
| medium | 100 | Moderate policy set |
| large | 1,000 | Large synthetic policy set |

This is a policy-count experiment, not a production workload forecast. It does not model real-world entity graphs, policy updates, concurrent requests, or complex context predicates.

## 2. Shared policy semantics

Each workload is generated from the same deterministic identity sequence:

`scale-agent-0000` through `scale-agent-(N-1)`.

For every identity, both engines must express one independent permit rule with exactly these conditions:

- principal is the generated agent identity;
- action is `calendar.event.create`;
- resource is `team-calendar`;
- request tenant is `org-scale`.

All other requests are denied by default. There is no explicit exception list, delegation, or revocation rule in this scale fixture. Those behaviors remain covered by the existing 15-case correctness corpus.

The Cedar policy should contain N individual `permit` policies. The Rego policy should contain N independently generated permit alternatives, not a single set/map membership shortcut. The generated source should make the number of alternatives directly inspectable.

The generator must use the same identity list and predicate values for both policy languages. The policy languages need not have identical syntax, but they must have the same observable authorization semantics.

## 3. Deterministic request corpus

For each N, generate and correctness-check these requests:

1. first matching identity: `scale-agent-0000` → ALLOW;
2. middle matching identity: `scale-agent-floor(N/2)` → ALLOW;
3. last matching identity: `scale-agent-(N-1)` → ALLOW;
4. unknown identity: `scale-agent-not-registered` → DENY;
5. matching identity with wrong tenant → DENY;
6. matching identity with wrong action → DENY;
7. matching identity with wrong resource → DENY.

The exact request JSON values must be identical between engines. The test harness must fail before timing if any result differs from the expected result or between engines.

## 4. Generation and provenance

A deterministic generator should produce, for each workload size:

- Cedar policy source;
- Rego policy source;
- request corpus JSON;
- manifest JSON containing workload size, ordered identity list, source SHA-256 values, request corpus SHA-256, and generator version.

Generation must be reproducible from a fixed seed or, preferably, avoid randomness entirely. Identity ordering must be stable. Do not hand-edit generated files.

OPA Wasm must be compiled separately for each Rego workload size. The measured OPA runtime must load the corresponding compiled module. Cedar must parse the corresponding generated Cedar source. Do not reuse the 15-case fixture's policy objects for scale measurements.

## 5. Measurement boundaries

Report separately for each workload size and request position:

- Cedar policy parsing time and OPA Wasm module loading time, reported separately from warm evaluation;
- OPA CLI Rego-to-Wasm compilation wall time, captured separately in each generated manifest;
- warm policy-only evaluation for all seven request cases;
- end-to-end evaluation including shared JSON Schema validation;
- Wasm module and policy source sizes.

The first scale experiment does not claim cold process startup or memory/RSS measurements. Those require a separate process-level harness and must be added as separate measurements. The current Rust harness reports Cedar parse time, Wasmtime module-load time, OPA CLI compilation duration from the manifest, source/module sizes, warm policy-only evaluation, and end-to-end evaluation including shared JSON Schema validation.

Keep the number of repetitions and evaluations per sample identical across engines and workload sizes. Alternate engine order. Preserve raw batch samples. Label percentiles as batch-duration percentiles unless individual requests are timed independently.

## 6. Acceptance criteria before publishing results

- [x] One deterministic generator emits both policy languages and shared request corpora.
- [x] Generated source and corpus hashes are included in each manifest and carried into benchmark results.
- [x] Cedar and OPA each contain N independent permit alternatives.
- [x] All seven cases pass for N = 10, 100, and 1,000 before any timing begins (21/21 passed in CI).
- [x] Unknown identity and wrong tenant/action/resource deny at every scale.
- [x] OPA compiles a distinct Wasm module for each workload size.
- [x] Cedar loads a distinct generated policy set for each workload size.
- [x] No policy engine is benchmarked against a lookup-based shortcut while the other evaluates N independent rules.
- [x] Results are explicitly described as synthetic policy-count scaling, not production capacity.
- [ ] Opt-in warm scale benchmark has been executed and independently reviewed.

## 7. Known limitations

Equal policy semantics and equal rule counts do not make Cedar and Rego internal execution algorithms identical. The result measures each engine's implementation of the same authorization problem, not a language-neutral primitive. Rule ordering may also affect evaluation cost; therefore first, middle, and last matching identities are reported separately, and the unknown identity exercises the no-match path.

The existing 15-case fixture remains the security/correctness gate for delegation shape, malformed input, tenant isolation, explicit deny, and undefined-result behavior. The scale corpus is additive and must not replace it.
