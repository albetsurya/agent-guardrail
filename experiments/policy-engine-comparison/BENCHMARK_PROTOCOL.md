# Policy Engine Benchmark Protocol

**Status:** Initial opt-in warm benchmark completed (Run #114); this protocol remains only partially implemented. See `BENCHMARK_RESULTS_RUN_114.md` for evidence and limitations.  
**Applies to:** Cedar Rust authorizer vs OPA/Rego compiled to Wasm and embedded through `opa-wasm`.

## 1. Questions

Measure, rather than assume:

1. What is the one-time initialization cost of each engine?
2. What is warm per-request policy evaluation latency?
3. How do latency and memory change as policy and entity/request sizes grow?
4. What is the incremental deployment footprint?
5. What is the effect of schema validation when it is included in the production request path?

Do not use results from this fixture as production capacity claims.

## 2. Fairness requirements

- Pin Rust toolchain, dependency lockfile, OPA CLI, Wasmtime version, compiler profile, and benchmark source commit.
- Run both engines on the same machine, OS image, CPU governor/power profile, and input corpus.
- Use semantically equivalent policy cases and identical normalized request values.
- Separate request-envelope JSON Schema validation from engine-native policy evaluation. Report both end-to-end adapter latency and policy-only latency; do not compare one engine with validation against another without it.
- Cedar and OPA must both be initialized before warm measurements. OPA's Wasmtime engine/module/store/policy must be reused; never rebuild a runtime per request unless measuring cold initialization.
- Keep debug logging and console output outside timed sections.
- Avoid running the two engines concurrently; run sequentially and alternate order between repetitions to reduce thermal/order bias.
- Do not silently drop errors, undefined results, or invalid requests from the reported corpus.

## 3. Workload corpus

Create versioned deterministic fixtures for:
- simple allow;
- explicit deny;
- default deny;
- delegated fixture allow and deny (labelled as untrusted fixture data);
- tenant mismatch;
- invalid request envelope;
- larger policy set (e.g. 10, 100, 1,000 rules);
- larger entity/context set where applicable.

The current spike corpus is a correctness fixture, not a sufficient throughput workload. Run #114 timed only eight valid fixture cases. Expand it before treating results as representative or making an engine decision. Each workload must include the same expected decision and a stable corpus hash.

## 4. Measurements

### Cold initialization

Measure separately:
- process startup to first usable policy decision;
- policy parse/compile/load time;
- peak resident memory during initialization;
- Wasm module size and final executable/deployment artifact size.

Run at least 30 independent process starts per engine. Report median, p95, minimum, maximum, and sample count. Do not mix cold-start samples with warm evaluation samples.

### Warm evaluation

After initialization and a fixed warm-up phase:
- run at least 100,000 evaluations per workload per repetition, where feasible;
- perform at least 10 independent repetitions;
- randomize or alternate engine order;
- report p50, p95, p99, mean, standard deviation, throughput, and sample count;
- report error/invalid counts separately.

Use a monotonic high-resolution clock and keep allocations/serialization treatment identical. If JSON parsing/serialization is outside the timed region, say so. If included, include it for both engines.

### Memory and footprint

Record:
- process RSS after initialization;
- peak RSS under sustained evaluation;
- incremental RSS attributable to each engine as best-effort, clearly labelled;
- Wasm module size, policy bundle size, and compiled executable size.

Use the same process measurement tool and sampling interval for both engines. Do not infer per-request allocation from RSS alone.

## 5. Environment record

Every result must record:
- CPU model, physical/logical cores, RAM;
- OS and kernel;
- Rust version, target triple, build profile, compiler flags;
- Cedar crate version;
- `opa-wasm`, Wasmtime, OPA CLI versions;
- lockfile hash and policy corpus hash;
- benchmark commit SHA;
- power/thermal conditions and whether the machine was shared/virtualized.

## 6. Correctness gate

Before any timed run:
- run the complete shared correctness corpus;
- assert Cedar and OPA agree with expected outcomes;
- fail the benchmark if an engine errors, returns undefined, or disagrees;
- verify that both engines consume the same request contract and policy semantics.

Performance results are invalid if correctness checks fail.

## 7. Reporting and interpretation

Publish raw samples (or a reproducible machine-readable artifact), summary statistics, commands, environment metadata, and exact commit SHA.

Do not select an engine on latency alone. Include:
- policy authoring and review ergonomics;
- schema/type safety and diagnostics;
- policy testing and debugging;
- runtime/dependency footprint;
- policy update and rollback design;
- operational complexity and security boundary fit.

A small synthetic fixture may not predict production performance. Treat differences smaller than run-to-run variance as inconclusive. No engine selection should be made until correctness parity, benchmark reproducibility, and operational trade-offs are reviewed together.


## 8. Current harness coverage (partial)

The current `--benchmark` runner is intentionally narrower than this protocol:

- It gates timing on the complete 15-case correctness corpus.
- It reuses initialized Cedar and OPA-Wasm instances and warms each valid case.
- Defaults to 100,000 evaluations per sample and 10 repetitions.
- Alternates engine order between repetitions.
- Measures shared JSON Schema validation alone, policy-only evaluation for each engine, and end-to-end adapter calls.
- Stores raw batch durations and summary statistics in `build/benchmark-results.json`.

A sample is the elapsed duration of a batch of N calls. The reported p50/p95/p99 are
percentiles across batch durations; they are **not** per-request latency percentiles.
Invalid request cases are correctness-gated but excluded from policy evaluation timing.
The harness now records the following environment and artifact metadata when
`--benchmark` is enabled:

- OS and architecture reported by Rust;
- available process parallelism;
- Rust compiler version (captured by CI);
- OPA CLI version (captured by CI);
- SHA-256 of `Cargo.lock`;
- OPA Wasm module byte size;
- benchmark executable byte size.

These fields improve reproducibility, but they are not a complete environment record.
CPU model, physical/logical core topology, RAM, kernel version, target triple, build
profile/compiler flags, Cedar crate version, `opa-wasm` and Wasmtime versions, policy
corpus hash, and power/virtualization conditions are still not recorded in the result.

The harness still does not measure cold initialization, large policy/entity workloads,
or process memory/RSS. Artifact byte sizes are recorded, but this does not replace a
full deployment-footprint analysis. The latest CI run validates the build and the
15-case correctness comparison; its opt-in warm benchmark step was skipped, so it
does not produce new performance measurements.

Therefore, the current harness does not yet satisfy the full measurement/reporting
protocol above. Do not publish its results as p95/p99 request latency or production
capacity data. Follow-up work must add larger deterministic workloads, cold-start
sampling, complete environment metadata, and memory/footprint collection before an
engine decision.
