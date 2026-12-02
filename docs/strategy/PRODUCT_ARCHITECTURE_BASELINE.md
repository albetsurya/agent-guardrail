# AgentGuardrail — Product & Architecture Baseline

**Status:** Working baseline · 2026-12-02  
**Purpose:** Consolidate the current product direction, research findings, UX principles, architecture hypotheses, and delivery sequence. This document is a planning baseline, not evidence that future capabilities have been implemented.

## 1. Product direction

**Working positioning**

> AgentGuardrail is vendor-neutral governance and security infrastructure for AI agents, designed to control agent identity, tool access, policy decisions, human approvals, execution, and audit across local and hybrid environments.

The intended product direction expands beyond the repository's current AI-coding workflow guardrails. That expansion is strategically promising but must be validated before replacing the current product requirements or public positioning.

### Product promise

Help teams give AI agents useful autonomy while keeping access, actions, and consequences bounded, explainable, and auditable.

### Product principles

1. **Security without friction:** the safest supported path should also be the easiest path.
2. **Secure by default:** sensible safe defaults; no need to become a policy expert to get started.
3. **Enforcement, not just observation:** governed tools must execute through the enforcement boundary; direct bypass must be prevented or explicitly identified as outside the protection boundary.
4. **Human authority is real:** caller-provided booleans or agent assertions are not proof of human approval.
5. **Explainable decisions:** every deny, approval requirement, or execution failure has a human-readable reason and safe next step.
6. **Progressive disclosure:** common workflows stay simple; advanced policy and forensic detail appear when needed.
7. **No silent failure or fallback:** security-critical failures are visible and fail safely.
8. **Developer freedom:** support agent frameworks and consumer languages without forcing users to write Rust.
9. **Evidence over claims:** policy decision, approval, execution, and execution result are distinct facts.
10. **Complexity must earn its place:** each new service, setting, prompt, approval, and dependency must justify the burden it adds.

## 2. Research synthesis

The following are current findings and hypotheses, not all validated product decisions.

| Area | Current finding | Remaining validation |
|---|---|---|
| Market and competitors | Adjacent products and building blocks include OPA, Cedar, Cerbos, and cloud/provider-specific agent gateways. A vendor-neutral, hybrid, self-hostable workflow is a possible differentiator. | Competitor capability matrix, target buyer, differentiation and willingness to pay. |
| Security and threat model | Major threats include gateway bypass, identity spoofing, privilege escalation, prompt injection, replay, TOCTOU, credential leakage, malicious tool servers, and unsafe agent delegation. | Formal threat model, attack trees, trust boundaries, abuse cases, security requirements. |
| Protocols | MCP is the first integration target; HTTP/REST follows. gRPC is deferred until justified. | MCP lifecycle, authentication, discovery, interception, error mapping, credential forwarding and compatibility tests. |
| Authorization | Authorization likely needs identity plus roles/attributes, resource, action, and request context. | Compare RBAC/ABAC, OPA/Rego, Cedar, and a constrained native model; define inheritance and conflict semantics. |
| Hybrid operations | Separate Control Plane and Data Plane logically. Local evaluation and cached signed policy bundles reduce cloud dependency. | Offline behavior, revocation, policy freshness, key rotation, local audit durability and synchronization. |
| UX/DX | Integration complexity, latency, approval fatigue, false denials, opaque errors, and operational burden can undermine adoption. | Usability tests with independent developers and measured onboarding/latency. |
| Business | Developer platform and security teams are plausible early audiences. | ICP, buyer/user split, pain severity, pricing and procurement expectations. |

### Research status labels

- **Finding:** supported by research or current implementation evidence.
- **Hypothesis:** plausible direction requiring validation.
- **Decision:** accepted through an ADR.
- **Target:** measurable engineering or UX goal, not a current performance guarantee.

Do not present hypotheses or targets as proven capabilities.

## 3. Product architecture direction

### Logical architecture

```text
AI Agents / Frameworks
        |
        v
AgentGuardrail Gateway  <---- policy / identity / approval context
        |
        v
Local Data Plane
  - Rust policy runtime
  - tool adapters
  - controlled execution
  - local secrets boundary
  - durable audit queue
        |
        v
External tools and resources

        ^ signed, versioned policy bundles / audit sync
        |
Cloud or self-hosted Control Plane
  - organizations and agent registry
  - policy authoring and distribution
  - approval management
  - central audit and observability
  - usage governance
```

The Control Plane must not become a mandatory network round-trip for every local policy decision. Offline behavior must be explicit and policy-dependent. Sensitive actions requiring live human authorization must not silently proceed when the authorization service is unavailable.

### Rust-first direction

Rust is the intended primary language for security-sensitive backend and infrastructure components, subject to the migration ADR and repository audit.

Candidate Rust components, introduced only when needed:

- domain and protocol contracts
- deterministic policy evaluator
- identity and authorization primitives
- MCP and HTTP gateway adapters
- controlled execution runtime
- audit event pipeline
- CLI and server processes

TypeScript remains appropriate for the dashboard and TypeScript SDK; Python may be supported as a consumer SDK. NAPI-RS is an integration boundary, not a requirement that every TypeScript feature be implemented in Rust.

Prefer a modular workspace and a small number of deployable processes before considering microservices. Do not create all candidate crates up front.

### Trust and execution semantics

- `ALLOW` means policy checks passed; it does not mean an action was executed.
- Approval must be bound to the exact agent, action/tool, normalized parameters, relevant policy/version context, expiry, and a non-replayable approval transaction.
- A caller-supplied boolean is never sufficient proof of human approval.
- Audit records must distinguish policy evaluation, approval request, approval decision, execution start, execution result, and external side effect where observable.
- The gateway can only claim enforcement for tool paths that cannot bypass it or whose bypass is detected and clearly outside the protected boundary.
- The pure policy evaluator must remain deterministic and side-effect-free. It must not access filesystem, network, wall clock, environment, or randomness.

## 4. Security without friction — UX requirements

### First-run experience

Target a first successful local integration in under 10 minutes for a developer following the quick start. This is a usability target to validate, not a guarantee.

The initial flow should:
1. install or run the gateway without requiring a source build;
2. connect one agent and one tool using a guided path;
3. start with a safe, understandable policy;
4. make one successful permitted tool call;
5. show what was allowed and why.

### Authorization experience

- Do not ask for human approval for every tool call.
- Use explicit, configurable policy and risk classification; do not infer risk from tool names alone.
- Low-risk, pre-authorized operations should proceed without interruption.
- Higher-risk operations should be constrained by policy and require human approval only when the policy says so.
- Approval screens must show the exact action, target, parameters or safe summary, impact, requesting agent, expiry, and decision consequences.
- No approval UX may provide a bypass around policy or weaken the trust boundary.

### Errors and observability

Every security-relevant error should state:
1. what happened;
2. why it happened;
3. whether execution occurred;
4. what safe next step is available.

Default views should prioritize agent health, recent activity, blocked actions, and pending approvals. Detailed policy traces and audit records should be available on demand, not forced into every workflow.

### Performance and usability targets

Initial targets for measurement:
- local policy evaluation p95: <= 5 ms;
- gateway overhead p95: <= 20 ms;
- gateway overhead p99: <= 50 ms;
- first successful integration: < 10 minutes.

Benchmark methodology must isolate gateway overhead from external tool execution, network latency, and approval wait time. Revise targets based on representative workloads and usability testing.

## 5. Delivery roadmap

### Track A — Complete the current Rust foundation (M0–M5)

Continue the existing security contract, domain model, deterministic evaluator, NAPI-RS adapter, shared fixtures, parity tests, and adversarial tests. Preserve the existing TypeScript Core responsibilities until a migration ADR explicitly changes them.

Current repository state at baseline creation:
- M2 PR #6 is open and draft.
- M3 PR #7 is open and draft, dependent on PR #6.
- CI run #274 for M3 commit `3935faed18873a867cfd6269ac90f28b915dd054` passed on Linux, macOS, and Windows.
- M3 adapter is not yet wired into production Core decision flows.
- PRs have not been merged.

**Exit gate:** mergeable, reviewed changes; current CI green; Rust/TypeScript contract parity; native module failure is explicit; no approval trust-boundary regression.

### Track B — Validate the platform design before broad implementation

1. Competitive analysis and product positioning.
2. Formal threat model and security requirements.
3. Authorization model and policy-language decision.
4. MCP/HTTP protocol and integration matrix.
5. Hybrid failure-mode and deployment design.
6. UX requirements and usability test plan.
7. ICP and monetization hypothesis.

**Exit gate:** unresolved high-risk trust boundaries are documented; authorization semantics are testable; first integration path is validated with developers.

### Track C — Build one end-to-end vertical slice

The first platform MVP should prove one complete protected workflow:

- one agent identity;
- one AgentGuardrail Gateway;
- one MCP tool;
- policy outcomes: ALLOW, DENY, REQUIRE_APPROVAL;
- actual tool execution forced through the gateway;
- human approval bound to the exact request;
- separate policy, approval, execution, and result audit events;
- understandable errors and a low-friction setup path.

Do not begin with multi-agent orchestration, a large dashboard, policy marketplace, or many protocol adapters.

### Track D — Expand only after evidence

Potential later capabilities: HTTP gateway, multiple agents/tools, policy distribution, hybrid administration, dashboard, observability, quotas, and organization management. Prioritize from validated user needs, not feature volume.

## 6. Architecture and product decision gates

Before adding a major subsystem, record:
- user problem and target persona;
- security property it provides;
- trust boundary and bypass analysis;
- expected UX and operational burden;
- latency/resource budget;
- failure and offline behavior;
- alternatives considered;
- tests and evidence required.

A feature should be deferred if its security benefit is unclear or its complexity is disproportionate.

## 7. Immediate next actions

1. Finish and integrate M3 safely; do not start platform runtime work on top of an unmerged dependency chain.
2. Audit the existing repository and current contracts against the proposed Rust-first direction.
3. Record the product expansion and Rust-first migration as explicit ADRs; keep them Proposed until the audit and product validation gates are satisfied.
4. Produce the formal threat model and authorization design before implementing the Gateway.
5. Validate the first-run and approval experience with developers before expanding the product surface.

## 8. Non-goals for the immediate phase

- Rewriting the existing application wholesale in Rust.
- Building every planned crate or microservice immediately.
- Adding a web dashboard before the enforcement workflow is proven.
- Claiming complete protection for tools that can bypass the gateway.
- Treating policy ALLOW as execution evidence.
- Treating a caller assertion as human approval.
- Introducing cloud dependency into every local policy decision.
- Optimizing for feature count at the expense of setup time and usability.
