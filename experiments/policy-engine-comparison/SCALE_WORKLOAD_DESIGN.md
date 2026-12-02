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
- [x] PR scale benchmark executed successfully in Runs #188 and #190; the separate opt-in warm benchmark remains skipped in PR CI. Independent review of the methodology and interpretation remains a follow-up.

## 7. Executed benchmark results

### Historical run #180 (superseded construction measurements)

Run [46834138467](https://github.com/albetsurya/agent-guardrail/actions/runs/46834138467), commit `9fce94a759b73a98180d2e5b3f0086f41d462aee`, produced the first scale result. Its warm evaluation results are retained in the historical report, but its coarse OPA module-load timer combined file I/O, Wasmtime engine creation, module compilation, runtime initialization, and policy-data initialization. Those construction figures are not directly comparable to Cedar parsing and are superseded by Run #188 below.

### Current scale benchmark — Run #188

**Status:** Completed successfully on 2026-12-02, commit `07d27c2b4f900aaf08be63bfa7cc6c348e094d76`. GitHub Actions run [46843254325](https://github.com/albetsurya/agent-guardrail/actions/runs/46843254325); artifact `policy-engine-benchmark-results`, ID `15586771017`. Formatting, Rego validation, workload generation, per-size Wasm compilation, the 15-case fixture corpus, all 21 scale correctness decisions, scale benchmark, and artifact upload succeeded.

#### Method

- Linux x86_64 GitHub-hosted runner; available parallelism reported as 4.
- Rust `1.100.1`; OPA CLI `1.23.0`.
- 1,000 warm-up evaluations per case; 10,000 evaluations per measured sample; five repetitions.
- Seven cases per workload; engine order alternated between repetitions.
- Reported ns/op is the mean batch duration divided by 10,000 operations. Throughput summary is the arithmetic mean of per-case throughput values. It is not an independently saturated load test.
- Artifact SHA-256: `9ebfc5178ba8a6b9ba1c8cdbe106f7216dd8bbf21061b9a414fb7aa37c8a5163`.

#### Warm evaluation summary

Averages below are arithmetic means across the seven request cases. Values are mean nanoseconds per operation; throughput is arithmetic mean of the seven per-case throughput values.

| Policies | Cedar policy-only | OPA-Wasm policy-only | OPA advantage | Cedar end-to-end | OPA-Wasm end-to-end |
|---:|---:|---:|---:|---:|---:|
| 10 | 17.16 µs/op (58,330 ops/s) | 4.88 µs/op (205,108 ops/s) | 3.52× | 17.76 µs/op (56,360 ops/s) | 5.24 µs/op (191,021 ops/s) |
| 100 | 73.79 µs/op (13,554 ops/s) | 13.71 µs/op (72,955 ops/s) | 5.38× | 74.80 µs/op (13,370 ops/s) | 14.05 µs/op (71,232 ops/s) |
| 1,000 | 631.74 µs/op (1,583 ops/s) | 107.29 µs/op (9,323 ops/s) | 5.89× | 632.15 µs/op (1,582 ops/s) | 108.51 µs/op (9,218 ops/s) |

OPA-Wasm was faster in all seven cases at all three policy counts. The per-case policy-only speedup ranged from 3.46× to 3.57× at 10 rules, 5.29× to 5.47× at 100 rules, and 5.75× to 6.00× at 1,000 rules. The advantage increased with policy count in this generated fixture. This is a result for this specific synthetic policy shape and runner, not a production engine ranking.

#### Construction and artifact measurements

The revised harness separates Wasmtime engine creation, Wasm module compilation, runtime initialization, policy-data initialization, and Wasm file reading. OPA CLI Rego-to-Wasm compilation remains a separate build-time measurement.

| Policies | Cedar source | Cedar parse | Wasm module | Wasm read | Wasmtime engine create | Wasm module compile | OPA runtime init | OPA policy data init | OPA CLI Rego compile |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 1,879 B | 0.385 ms | 137,131 B | 0.027 ms | 0.018 ms | 59.732 ms | 0.172 ms | 0.005 ms | 27.704 ms |
| 100 | 18,799 B | 1.757 ms | 153,962 B | 0.021 ms | 0.018 ms | 52.674 ms | 0.195 ms | 0.006 ms | 43.811 ms |
| 1,000 | 187,999 B | 21.278 ms | 322,265 B | 0.037 ms | 0.019 ms | 211.578 ms | 0.168 ms | 0.005 ms | 166.569 ms |

Do not sum these into a single cold-start claim: this harness measures selected construction stages in one process and does not measure cold process startup. In particular, Wasmtime module compilation is a substantial one-time cost in this run, while runtime and policy-data initialization are comparatively small. The OPA CLI compilation column is a separate authoring/build pipeline cost and is not part of runtime module loading or warm evaluation.

#### Interpretation and limitations

- The revised warm results still show a substantial OPA-Wasm advantage, but the measured ratios are lower than Run #180: 3.52×, 5.38×, and 5.89× policy-only. Use Run #188 as the current result because it corresponds to the corrected instrumentation and current commit.
- The construction breakdown shows that Wasmtime module compilation dominates the measured OPA initialization stages in this harness. Cedar parsing is materially cheaper in these fixtures, especially at 1,000 rules. This is an important startup trade-off against OPA-Wasm's warm evaluation throughput.
- These figures are not per-request latency percentiles. The JSON contains five batch-duration samples per case; p50/p95/p99 are percentiles over those five batch durations and are too coarse to support tail-latency claims.
- The runner metadata does not include CPU model, RAM, kernel, or thermal/power state. This is one hosted CI run, not a controlled repeatable benchmark environment.
- No cold process startup, RSS/peak memory, concurrent load, policy update cost, realistic entity/context graph, or production-shaped policy complexity was measured.
- Cedar's policy-only path includes Cedar-native Context/Request schema checks, while OPA executes Rego defensive guards; their internal validation paths are not identical.
- This result supports continuing OPA-Wasm evaluation for warm throughput at larger rule counts. It does **not** decide the engine architecture by itself; policy authoring, diagnostics, operational footprint, runtime isolation, distribution/signing, startup behavior, and security boundary fit still require evaluation.

### Same-commit replication — Run #190

**Status:** Completed successfully on 2026-12-02 against the documentation commit `1ca4c0ac7ed1883f2d85b69fbbecdff1910ceb23`. GitHub Actions run [46869136173](https://github.com/albetsurya/agent-guardrail/actions/runs/46869136173); artifact `policy-engine-benchmark-results`, ID `15597899674`, SHA-256 `79994a6c1c21a107dbb29c8e7fd361bace967ad1a438afa6b3375cae7e141b5b`. The fixture corpus, all 21 scale correctness decisions, per-size Rego compilation, scale benchmark, and artifact upload succeeded. This was a repeat benchmark on the same source commit, not a code change.

The methodology and environment settings matched Run #188: Linux x86_64 hosted runner, four reported parallelism slots, Rust `1.100.1`, OPA CLI `1.23.0`, 1,000 warmups per case, 10,000 evaluations per sample, five repetitions, and seven cases per workload.

#### Warm evaluation summary

Arithmetic means across seven cases; throughput is the arithmetic mean of per-case throughput values.

| Policies | Cedar policy-only | OPA-Wasm policy-only | OPA advantage | Cedar end-to-end | OPA-Wasm end-to-end |
|---:|---:|---:|---:|---:|---:|
| 10 | 17.39 µs/op (57,494 ops/s) | 4.56 µs/op (219,203 ops/s) | 3.81× | 17.76 µs/op (56,306 ops/s) | 4.82 µs/op (207,377 ops/s) |
| 100 | 88.58 µs/op (11,289 ops/s) | 12.75 µs/op (78,405 ops/s) | 6.95× | 88.93 µs/op (11,245 ops/s) | 13.15 µs/op (76,073 ops/s) |
| 1,000 | 807.26 µs/op (1,239 ops/s) | 100.34 µs/op (9,966 ops/s) | 8.04× | 808.06 µs/op (1,238 ops/s) | 101.54 µs/op (9,848 ops/s) |

OPA-Wasm was faster in all seven request cases at all three policy counts. The policy-only per-case speedup range was 3.70×–3.89× at 10 rules, 6.87×–7.17× at 100 rules, and 8.00×–8.07× at 1,000 rules.

#### Construction measurements

| Policies | Cedar parse | Wasm read | Wasmtime engine create | Wasm module compile | OPA runtime init | OPA policy data init |
|---:|---:|---:|---:|---:|---:|---:|
| 10 | 0.305 ms | 0.026 ms | 0.015 ms | 62.774 ms | 0.225 ms | 0.011 ms |
| 100 | 1.635 ms | 0.024 ms | 0.021 ms | 50.562 ms | 0.176 ms | 0.006 ms |
| 1,000 | 18.573 ms | 0.058 ms | 0.024 ms | 191.468 ms | 0.229 ms | 0.007 ms |

OPA CLI Rego-to-Wasm compilation is separately recorded in each workload manifest at 21.644 ms, 43.181 ms, and 132.326 ms for 10, 100, and 1,000 rules respectively. This is a build-time measurement, not runtime module loading.

#### Replication interpretation

The same-commit repeat preserves the qualitative result—OPA-Wasm wins every tested case—but the measured speedup is higher than Run #188 at all three scales (3.81× vs 3.52×; 6.95× vs 5.38×; 8.04× vs 5.89×). Cedar means also increased materially at 100 and 1,000 rules, while OPA-Wasm means changed less. These differences demonstrate meaningful hosted-runner/sample variability and make it inappropriate to publish one run as a stable performance ratio.

Use Run #188 and Run #190 together as two observations, not as a pooled production estimate. A controlled runner with recorded CPU/RAM/kernel, more independent repetitions, and request-level timing is still required. All previous limitations remain: synthetic simple predicates, batch-derived percentiles, no cold process startup, RSS, concurrency, policy update cost, or production-shaped entity/context graph.

### Additional same-commit replication — Run #191

**Status:** Completed successfully on 2026-12-02 against commit `6e7d5cc384446a96d93f02b89db311f32b38219f`. GitHub Actions run [46876845552](https://github.com/albetsurya/agent-guardrail/actions/runs/46876845552); artifact `policy-engine-benchmark-results`, ID `15601793279`, SHA-256 `21359c168205308cba4d458fdac8c73eedf08b7bd9c4c9118f7894c8fd3685f1`. The fixture corpus and all 21 scale correctness decisions passed before timing; per-size OPA compilation, scale benchmark, and artifact upload succeeded.

Methodology and runner metadata matched Runs #188 and #190: Linux x86_64 GitHub-hosted runner, available parallelism 4, Rust `1.100.1`, OPA CLI `1.23.0`, 1,000 warmups per case, 10,000 evaluations per sample, five repetitions, and seven cases per workload.

#### Warm evaluation summary

Arithmetic means across the seven cases; throughput is the arithmetic mean of per-case throughput values.

| Policies | Cedar policy-only | OPA-Wasm policy-only | OPA advantage | Cedar end-to-end | OPA-Wasm end-to-end |
|---:|---:|---:|---:|---:|---:|
| 10 | 13.21 µs/op (75,767 ops/s) | 3.90 µs/op (256,892 ops/s) | 3.39× | 13.60 µs/op (73,627 ops/s) | 4.13 µs/op (242,341 ops/s) |
| 100 | 59.68 µs/op (16,757 ops/s) | 10.82 µs/op (92,499 ops/s) | 5.52× | 60.15 µs/op (16,627 ops/s) | 11.03 µs/op (90,740 ops/s) |
| 1,000 | 541.27 µs/op (1,848 ops/s) | 81.91 µs/op (12,211 ops/s) | 6.61× | 541.68 µs/op (1,846 ops/s) | 82.54 µs/op (12,120 ops/s) |

OPA-Wasm was faster in all seven request cases at all three scales. Per-case policy-only speedup ranged from 3.27×–3.44× at 10 rules, 5.31×–5.77× at 100 rules, and 6.46×–6.72× at 1,000 rules.

#### Construction measurements

| Policies | Cedar parse | Wasm read | Wasmtime engine create | Wasm module compile | OPA runtime init | OPA policy data init | OPA CLI Rego compile |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 0.337 ms | 0.026 ms | 0.017 ms | 44.212 ms | 0.175 ms | 0.007 ms | 21.214 ms |
| 100 | 1.577 ms | 0.019 ms | 0.020 ms | 40.354 ms | 0.165 ms | 0.005 ms | 28.033 ms |
| 1,000 | 19.780 ms | 0.040 ms | 0.023 ms | 178.910 ms | 0.172 ms | 0.006 ms | 103.524 ms |

OPA CLI Rego-to-Wasm compilation is a separate build-time stage, not runtime module loading. The Wasmtime module compilation figures are measured separately from engine creation, runtime initialization, and policy-data initialization.

#### Three-run interpretation

Runs #188, #190, and #191 all passed the same 21-case scale correctness gate, and OPA-Wasm was faster in every measured request case in all three runs. However, arithmetic-mean policy-only speedups differed:

| Policies | Run #188 | Run #190 | Run #191 |
|---:|---:|---:|---:|
| 10 | 3.52× | 3.81× | 3.39× |
| 100 | 5.38× | 6.95× | 5.52× |
| 1,000 | 5.89× | 8.04× | 6.61× |

The qualitative result is consistent, but the ratios vary materially across hosted runs. In particular, Run #190 is an unusually strong OPA-Wasm result relative to the other two. Do not pool these values into a production estimate or present a single speedup as stable. The experiment supports continuing OPA-Wasm evaluation for warm throughput, but cannot decide the engine architecture. Controlled hardware, more repetitions, process-level startup/RSS, concurrency, request-level latency, and representative policies/entities remain necessary.

## 8. Known limitations



Equal policy semantics and equal rule counts do not make Cedar and Rego internal execution algorithms identical. The result measures each engine's implementation of the same authorization problem, not a language-neutral primitive. Rule ordering may also affect evaluation cost; therefore first, middle, and last matching identities are reported separately, and the unknown identity exercises the no-match path.

The existing 15-case fixture remains the security/correctness gate for delegation shape, malformed input, tenant isolation, explicit deny, and undefined-result behavior. The scale corpus is additive and must not replace it.
