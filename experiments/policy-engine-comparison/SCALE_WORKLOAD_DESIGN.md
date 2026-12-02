# Deterministic Policy-Scale Workload Design

**Status:** Generator, correctness gate, and scale benchmark implemented. The PR scale benchmark completed successfully on 2026-12-02; all 21 scale decisions passed before timing. 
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
- [x] Opt-in warm scale benchmark executed successfully in PR CI (Run #180; results documented below). Independent review of the methodology and interpretation remains a follow-up.

## 7. Executed benchmark results (2026-12-02)

**Status:** PR scale benchmark completed successfully in GitHub Actions run [46834138467](https://github.com/albetsurya/agent-guardrail/actions/runs/46834138467), commit `9fce94a759b73a98180d2e5b3f0086f41d462aee`. The workflow passed formatting, Rego validation, generation, compilation, all 21 scale correctness decisions, and the Rust scale benchmark. Artifact: `policy-engine-benchmark-results` (run artifact ID `15582441328`).

### Method

- Linux x86_64 GitHub-hosted runner; available parallelism reported as 4.
- Rust `1.100.1`; OPA CLI `1.23.0`.
- 1,000 warm-up evaluations per case; 10,000 evaluations per measured sample; five repetitions.
- Seven cases per workload; engine order alternated between repetitions.
- Reported ns/op is the mean batch duration divided by 10,000 operations. Throughput is derived from the same batch means. It is not an independently saturated load test.

### Warm evaluation summary

Averages below are arithmetic means across the seven request cases. Values are mean nanoseconds per operation; throughput is the arithmetic mean of per-case throughput values.

| Policies | Cedar policy-only | OPA-Wasm policy-only | OPA advantage | Cedar end-to-end | OPA-Wasm end-to-end |
|---:|---:|---:|---:|---:|---:|
| 10 | 15.57 µs/op (64,266 ops/s) | 4.05 µs/op (247,240 ops/s) | 3.85× | 15.81 µs/op (63,288 ops/s) | 4.26 µs/op (234,875 ops/s) |
| 100 | 79.96 µs/op (12,507 ops/s) | 11.45 µs/op (87,322 ops/s) | 6.98× | 80.50 µs/op (12,423 ops/s) | 11.83 µs/op (84,729 ops/s) |
| 1,000 | 731.43 µs/op (1,367 ops/s) | 89.30 µs/op (11,199 ops/s) | 8.19× | 732.69 µs/op (1,365 ops/s) | 89.66 µs/op (11,154 ops/s) |

OPA-Wasm was faster in all seven cases at all three policy counts. The advantage increased with policy count in this generated fixture. This is a result for this specific synthetic policy shape and runner, not a production engine ranking.

### Construction and artifact measurements

| Policies | Cedar source | Cedar parse | OPA Wasm module | OPA module load | OPA CLI compile |
|---:|---:|---:|---:|---:|---:|
| 10 | 1,879 B | 0.233 ms | 137,131 B | 46.48 ms | 21.43 ms |
| 100 | 18,799 B | 1.714 ms | 153,962 B | 51.88 ms | 29.01 ms |
| 1,000 | 187,999 B | 17.770 ms | 322,265 B | 197.83 ms | 113.92 ms |

OPA CLI compile duration is measured separately and is not included in warm evaluation. Cedar parse and OPA module load are construction measurements, not cold process startup.

### Interpretation and limitations

- The measured policy-only advantage for OPA-Wasm is approximately 3.85×, 6.98×, and 8.19× at 10, 100, and 1,000 rules respectively. End-to-end results show a similar pattern because the shared JSON Schema validation cost is small relative to engine evaluation at these sizes.
- These figures are not per-request latency percentiles. The JSON contains five batch-duration samples per case; p50/p95/p99 are percentiles over those five batch durations and are too coarse to support tail-latency claims.
- The runner metadata does not include CPU model, RAM, kernel, or thermal/power state. This is one hosted CI run, not a controlled repeatable benchmark environment.
- No cold process startup, RSS/peak memory, concurrent load, policy update cost, realistic entity/context graph, or production-shaped policy complexity was measured.
- Cedar's policy-only path includes Cedar-native Context/Request schema checks, while OPA executes Rego defensive guards; their internal validation paths are not identical.
- This result supports continuing OPA-Wasm evaluation for warm throughput at larger rule counts. It does **not** decide the engine architecture by itself; policy authoring, diagnostics, operational footprint, runtime isolation, distribution/signing, and security boundary fit still require evaluation.

## 8. Known limitations



Equal policy semantics and equal rule counts do not make Cedar and Rego internal execution algorithms identical. The result measures each engine's implementation of the same authorization problem, not a language-neutral primitive. Rule ordering may also affect evaluation cost; therefore first, middle, and last matching identities are reported separately, and the unknown identity exercises the no-match path.

The existing 15-case fixture remains the security/correctness gate for delegation shape, malformed input, tenant isolation, explicit deny, and undefined-result behavior. The scale corpus is additive and must not replace it.
