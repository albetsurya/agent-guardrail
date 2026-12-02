# Policy Engine Selection Matrix

**Status:** Evaluation framework; no engine selected.
**Scope:** Compare the existing hand-written Rust evaluator, Cedar embedded in Rust, and OPA/Rego compiled to WebAssembly for AgentGuardrail's policy decision point (PDP).
**Non-goal:** This document does not authorize replacing the current Rust evaluator or integrating either experimental engine into the production Core.

## Executive recommendation

Keep the current deterministic, hand-written Rust evaluator as the MVP PDP. Keep Cedar and OPA-Wasm as evaluated extension candidates. Do not select OPA solely because it won the synthetic warm-evaluation benchmark.

The current AgentGuardrail policy surface is narrow and versioned: scope proposal gating, approval-context consistency, revision checks, and fail-closed validation. A small pure Rust evaluator has the smallest dependency and operational surface for those rules. Cedar or OPA becomes justified when customers need independently authored, frequently updated, tenant-specific, or centrally distributed policies that would otherwise force AgentGuardrail to build a policy language and administration system itself.

This is a provisional product-fit recommendation, not a permanent engine decision.

## Candidate comparison

| Dimension | Hand-written Rust (current) | Cedar embedded | OPA/Rego-Wasm |
|---|---|---|---|
| Current implementation fit | Direct fit for the small versioned domain rules | Experimental spike only | Experimental spike only |
| Warm evaluation evidence | Not measured in the Cedar/OPA spike; no comparative claim | Slower in all tested synthetic scale cases | Faster in all tested synthetic scale cases |
| Construction cost | Existing Rust crate build; runtime initialization not separately benchmarked | Policy parse measured at 0.337–19.780 ms across Run #191 | Wasmtime module compilation measured at 40.354–178.910 ms in Run #191; CLI Rego compilation is separate build-time work |
| Policy authoring | Rust code changes and releases | Cedar policy language and schemas | Rego policy language and OPA toolchain |
| Dynamic policy updates | Requires application release unless a data-driven rule layer is added | Candidate for loading policy sets independently from application code | Candidate for distributing compiled policy bundles independently from application code |
| Runtime footprint | Lowest expected moving parts; measure before claiming resource superiority | Cedar evaluator/library in Rust process | Wasmtime plus OPA-Wasm runtime and policy module |
| Diagnostics | AgentGuardrail-owned stable reason codes | Must map Cedar diagnostics to stable AgentGuardrail reasons | Must map OPA undefined/deny/error and diagnostics to stable AgentGuardrail reasons |
| Policy packaging/distribution | Application release and versioning | Define schema/policy bundle versioning and integrity controls | Define bundle/module versioning, integrity controls, and runtime compatibility |
| Security responsibilities | Application still owns authenticated identity, approval, audit, and enforcement | Same; PDP result is not authentication or approval | Same; PDP result is not authentication or approval |
| Operational maturity | Existing code path and tests | New dependency and operational model | New runtime, Wasm compilation and bundle pipeline |
| Current decision | Retain for MVP | Keep as candidate | Keep as candidate |

## What the benchmark does and does not prove

Runs #188, #190, and #191 use the same deterministic synthetic policy-count workload: 10, 100, and 1,000 independent identity permits, seven request cases per size, 1,000 warmups, 10,000 evaluations per sample, and five repetitions.

All 21 decisions passed in each run. OPA-Wasm was faster in every tested request case. The arithmetic-mean policy-only speedups were:

| Rules | Run #188 | Run #190 | Run #191 |
|---:|---:|---:|---:|
| 10 | 3.52× | 3.81× | 3.39× |
| 100 | 5.38× | 6.95× | 5.52× |
| 1,000 | 5.89× | 8.04× | 6.61× |

This is useful evidence that OPA-Wasm can deliver higher warm throughput for this particular generated policy shape. The variation between hosted runs means the ratios must not be treated as stable capacity estimates.

Run #191 construction measurements:

| Rules | Cedar parse | Wasmtime module compile | OPA CLI Rego compile |
|---:|---:|---:|---:|
| 10 | 0.337 ms | 44.212 ms | 21.214 ms |
| 100 | 1.577 ms | 40.354 ms | 28.033 ms |
| 1,000 | 19.780 ms | 178.910 ms | 103.524 ms |

OPA CLI Rego compilation is a build/authoring pipeline measurement, not runtime loading. Wasmtime module compilation is measured separately from engine creation, runtime initialization, and policy-data initialization. These figures are not a complete cold-start comparison: process startup, RSS/peak memory, concurrency, policy updates, realistic entity/context graphs, and production-shaped rules were not measured.

The benchmark also does not compare either engine with the current hand-written Rust evaluator. No performance conclusion about the current evaluator follows from these Cedar/OPA results.

## Non-negotiable security boundary

Regardless of PDP choice:

1. A policy decision is not proof of authenticated agent identity.
2. `ALLOW` means only that the evaluated policy checks passed. It does not mean a human approved the action, the action executed, or an external side effect occurred.
3. A caller-supplied boolean such as `user_confirmed: true` is not human authorization.
4. Approval must be produced by a trusted interaction boundary and bound to the exact principal, action/tool, normalized parameters, target resource, policy context/version, expiry, and single-use/replay protection.
5. The gateway must mediate the actual tool/action execution path. Calls that bypass it are outside its enforcement and audit guarantees.
6. Keep separate events for policy decision, approval request/decision, execution start/result, and observed external side effect.
7. Hybrid/offline behavior must be explicit. If required approval or policy freshness cannot be established, sensitive operations fail closed or defer.

Cedar and OPA-Wasm are policy decision engines, not substitutes for these controls.

## Decision gates before adopting Cedar or OPA-Wasm

Adopt an external PDP only when at least one product requirement cannot be served cleanly by the current deterministic Rust evaluator—for example, customer-authored policy, frequent policy changes without application releases, policy delegation across teams, or a need for a mature policy administration ecosystem.

Before an engine ADR is accepted, complete all of these:

- [ ] Define representative policy scenarios from real AgentGuardrail product requirements, not only independent identity permits.
- [ ] Include tenant isolation, explicit deny/permit precedence, missing attributes, malformed context, delegation boundaries, resource hierarchy, and policy-version transitions.
- [ ] Make the request normalization and validation boundary identical before comparing engines.
- [ ] Add controlled-runner repetitions with recorded CPU, RAM, OS/kernel, and toolchain versions.
- [ ] Measure cold process startup, module/policy load, warm request-level latency, concurrency, RSS/peak memory, and policy update/rollback.
- [ ] Compare diagnostics and stable reason-code mapping, not just ALLOW/DENY parity.
- [ ] Define signed policy bundle provenance, integrity, rollback, cache freshness, and offline behavior.
- [ ] Verify that policy changes cannot bypass human approval, authorization intersection, or gateway execution enforcement.
- [ ] Document migration and fallback behavior without silently switching evaluators.
- [ ] Add a cross-engine golden corpus and adversarial tests to CI.

## Current decision

**Retain the current hand-written Rust evaluator for the existing MVP domain rules. Do not merge either experimental adapter into production Core.** Continue the Cedar/OPA spike only to answer future dynamic-policy requirements. Revisit this decision when the product has concrete customer-authored policy use cases or a representative production-shaped workload.

Related evidence: [Run #188](https://github.com/albetsurya/agent-guardrail/actions/runs/46843254325), [Run #190](https://github.com/albetsurya/agent-guardrail/actions/runs/46869136173), [Run #191](https://github.com/albetsurya/agent-guardrail/actions/runs/46876845552).
