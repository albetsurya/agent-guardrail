# Cedar vs OPA-Wasm — Initial Benchmark Results

**Status:** Initial diagnostic benchmark completed; not a production capacity benchmark.  
**Run:** [GitHub Actions #114](https://github.com/albetsurya/agent-guardrail/actions/runs/46824437980)  
**Branch:** `experiment/policy-engine-comparison`  
**Commit tested:** `1b503dd3d826808236c5349dd85b3202ae2a49fb`  
**Artifact:** `policy-engine-benchmark-results` (artifact ID `15577747273`)  
**Artifact SHA-256:** `204989c692620a3799291559b442ccfec5086a8dda1325b522355e145d82a69d`

## 1. Execution and correctness

The workflow completed successfully. Rust formatting, strict Rego validation, OPA-Wasm bundle build, the 15-case comparison, the opt-in benchmark, and artifact upload all passed.

- Correctness corpus: 15/15 cases passed (8 valid policy requests and 7 invalid request envelopes).
- Benchmark: 100,000 evaluations per sample × 10 repetitions.
- Warmup: 1,000 iterations per valid case.
- Timed valid workloads: 8.
- Invalid requests were correctness-gated but not timed as policy evaluations.
- The benchmark reused initialized Cedar and OPA-Wasm instances and alternated engine order between repetitions.

## 2. Aggregate result

Arithmetic mean of the eight per-case `mean_ns_per_operation` values:

| Measurement | Cedar | OPA-Wasm | OPA-Wasm speed advantage |
|---|---:|---:|---:|
| Policy-only | 12.512 µs/op | 5.328 µs/op | 2.35× |
| End-to-end adapter | 12.860 µs/op | 5.655 µs/op | 2.27× |

OPA-Wasm was faster in all eight individual valid fixture cases in this run. Per-case ratios ranged from 2.14× to 2.63× for policy-only and 2.09× to 2.52× end-to-end.

These are averages of per-case means, not a pooled latency distribution or per-request p95/p99.

## 3. Per-case mean latency

| Valid fixture case | Cedar policy-only | OPA-Wasm policy-only | Cedar end-to-end | OPA-Wasm end-to-end |
|---|---:|---:|---:|---:|
| Matching agent and resource | 12.29 µs | 5.11 µs | 12.61 µs | 5.43 µs |
| Cross-tenant request | 11.59 µs | 5.43 µs | 11.95 µs | 5.73 µs |
| Delegated subject on fixture allowlist | 15.86 µs | 6.80 µs | 16.29 µs | 7.21 µs |
| Delegated subject outside fixture allowlist | 15.56 µs | 5.95 µs | 16.00 µs | 6.35 µs |
| Unregistered agent | 10.77 µs | 4.63 µs | 11.08 µs | 4.95 µs |
| Revoked agent explicit deny | 11.67 µs | 4.44 µs | 11.88 µs | 4.73 µs |
| Wrong target resource | 11.31 µs | 5.26 µs | 11.66 µs | 5.55 µs |
| Wrong action | 11.05 µs | 4.99 µs | 11.41 µs | 5.29 µs |

## 4. Environment captured

The artifact records:
- OS: Linux
- Architecture: x86_64
- Available parallelism: 4

The harness did **not** record CPU model, RAM, kernel, power/thermal conditions, Rust toolchain version, target triple, or full dependency/runtime versions in the result JSON. Do not infer those values from the GitHub-hosted runner label.

## 5. Interpretation and fairness limitations

1. The corpus is a small synthetic fixture (8 valid requests), not representative of large real-world policies, entity stores, or high-cardinality tenant data.
2. Cedar's policy-only path still performs Cedar-native Context/Request schema checks. OPA's policy path still executes Rego defensive guards. These checks are not semantically identical, so the policy-only comparison is informative but not perfectly like-for-like.
3. The end-to-end adapter includes shared JSON Schema validation, but does not represent the complete AgentGuardrail gateway request path.
4. Reported p50/p95/p99 values in the raw JSON are percentiles over 10 batch durations, not per-request latency percentiles. With only 10 samples, p95/p99 are especially coarse.
5. The run measures warm evaluation only. It does not measure cold initialization, RSS/peak memory, binary or bundle footprint, large policy/entity workloads, concurrent load, or tail latency under contention.
6. A single CI-hosted run is vulnerable to host variability and is not sufficient to establish a stable performance ranking.

## 6. Preliminary decision

**Performance-only result:** OPA-Wasm wins this fixture benchmark, with approximately 2.35× lower mean policy-only time and 2.27× lower mean end-to-end adapter time.

**Architecture decision:** no final engine selection is made from this run alone. The result is a meaningful signal, not a production decision. Cedar remains a viable Rust-native authorization PDP candidate; OPA-Wasm remains a viable option where Rego portability and measured warm throughput justify its Wasmtime/runtime and policy packaging surface.

Before final ADR approval, run:
- repeated controlled runs on a documented, stable runner;
- larger deterministic policy and entity/context workloads;
- cold-start and memory/footprint measurements;
- per-request latency or a benchmark harness that can produce valid request-level distributions;
- an explicitly equivalent validation boundary for both engines.

Regardless of engine, ALLOW remains only a policy decision. Approval, trusted delegation verification, gateway enforcement, execution, and observed side effects remain separate security controls.
