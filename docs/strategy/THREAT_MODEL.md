# AgentGuardrail Threat Model

**Status:** Draft for architecture review  
**Date:** 2026-12-02  
**Scope:** Proposed AI agent governance platform; this document does not describe protections already present in the current product.

## 1. Purpose

Identify the principal assets, trust boundaries, attack paths, and security requirements for a vendor-neutral AI agent governance gateway. Use this threat model to guide architecture, implementation, and adversarial tests before claiming runtime enforcement.

This is an initial threat model. Risk ratings are provisional and must be revisited with concrete deployment assumptions, target customers, and abuse-case testing.

## 2. System under consideration

Proposed logical flow:

```text
Agent / Orchestrator
      |
      | untrusted tool request + authenticated agent context
      v
AgentGuardrail Gateway (PEP)
      |             \
      |              \ approval request / decision
      v               v
Policy Decision     Human Approval Authority
Point (PDP)               |
      |                   |
      +------ exact request binding
      |
      v
Controlled Tool Executor
      |
      v
External MCP / HTTP Tool / Resource

Control Plane:
  identity registry, policy authoring/signing, approval service,
  policy distribution, central audit and administration

Data Plane:
  gateway, local policy runtime, tool adapters, execution,
  local secret boundary, durable audit queue
```

The Gateway is intended to act as the Policy Enforcement Point (PEP); the policy evaluator is a Policy Decision Point (PDP). These are logical roles and do not require separate network services.

## 3. Assets to protect

| Asset | Security property |
|---|---|
| Agent identity and delegation context | Authenticity, integrity, bounded delegation |
| User and service credentials | Confidentiality, least privilege, revocability |
| Tool registry and tool schemas | Integrity, provenance, version pinning |
| Policies and policy bundles | Integrity, authenticity, rollback resistance |
| Approval records | Authenticity, integrity, request binding, replay resistance |
| Tool parameters and execution context | Integrity, correct target and tenant binding |
| External resources | Confidentiality, integrity, availability |
| Audit events and execution evidence | Integrity, ordering, provenance, retention |
| Gateway and Data Plane availability | Availability and safe failure behavior |
| Tenant and organization boundaries | Confidentiality and isolation |

## 4. Trust boundaries and assumptions

### Trust boundaries

1. **Agent to Gateway:** agent-generated plans, tool names, arguments, metadata, and claims are untrusted input. The Gateway must derive principal identity from a verifiable authentication context, not from an agent-supplied identity string.
2. **Gateway to policy evaluator:** only validated, normalized, versioned inputs cross this boundary. The evaluator must remain deterministic and side-effect-free.
3. **Gateway to approval authority:** approval is a separate human-authorized operation, not a field the agent can set.
4. **Gateway to tool server/resource:** external tools may be malicious, compromised, misconfigured, or simply return misleading content.
5. **Control Plane to Data Plane:** policy bundles, revocations, identity metadata, and configuration cross a distribution boundary and require authenticity, integrity, versioning, and freshness rules.
6. **Data Plane to Control Plane:** audit synchronization and health telemetry must not leak secrets or become a dependency for every local decision.
7. **Tenant boundary:** every identity, policy, approval, tool, secret, and audit query must be scoped to the authenticated organization/tenant.

### Assumptions

- The model and agent planner are not trusted security authorities.
- Tool descriptions, retrieved documents, prompts, tool outputs, and agent-to-agent messages may contain attacker-controlled content.
- A tool's declared schema does not prove that its implementation is safe.
- A gateway cannot enforce calls that bypass it unless the surrounding deployment prevents or detects those paths.
- A compromised host administrator or kernel is outside the protection boundary of an ordinary user-space gateway; deployments needing stronger isolation must use OS/container controls.
- A successful policy decision does not prove an external side effect occurred.

## 5. Threat register

Severity and priority below are provisional. Priority P0 means the first protected vertical slice must address the threat or explicitly constrain its exposure.

| ID | Threat / abuse case | Impact | Initial priority |
|---|---|---|---|
| AG-T01 | Gateway bypass: agent or host invokes the underlying tool directly | Policy and audit controls are bypassed; false assurance | Critical / P0 |
| AG-T02 | Agent identity spoofing or confused delegation | Unauthorized access, incorrect attribution, privilege escalation | Critical / P0 |
| AG-T03 | Prompt injection or malicious tool output redirects the agent toward harmful legitimate tools | Data exfiltration, destructive or unintended actions | High / P0 |
| AG-T04 | Excessive tool privilege or unsafe tool composition | Overbroad reads/writes, lateral movement, costly actions | Critical / P0 |
| AG-T05 | Forged, replayed, stale, or mismatched human approval | Unauthorized high-impact execution | Critical / P0 |
| AG-T06 | TOCTOU between policy/approval and execution | A different action or target executes than the one approved | Critical / P0 |
| AG-T07 | MCP OAuth token confusion, audience mismatch, or token passthrough | Credential theft, confused deputy, cross-resource access | Critical / P0 for remote OAuth mode |
| AG-T08 | Malicious or compromised MCP server/tool package | Data theft, altered results, unexpected side effects | High / P1 |
| AG-T09 | Tampered, downgraded, stale, or rolled-back policy bundle | Data Plane enforces weaker or outdated rules | Critical / P0 for hybrid |
| AG-T10 | Audit gaps, forged events, or misleading ALLOW/EXECUTED semantics | Incident response and compliance evidence become unreliable | High / P0 |
| AG-T11 | Resource exhaustion, recursive tool chains, or provider outage | Gateway or downstream service unavailable; runaway cost | High / P1 |
| AG-T12 | Secret leakage through logs, traces, errors, tool arguments, or crash output | Credential compromise and data exposure | Critical / P0 |
| AG-T13 | Cross-tenant identifier or cache confusion | Tenant data exposure or cross-tenant execution | Critical / P0 before multi-tenancy |
| AG-T14 | Unsafe failure behavior during Control Plane/network outage | Unauthorized execution or avoidable service interruption | High / P0 for hybrid |

## 6. Required mitigations and design constraints

### AG-T01 — Gateway bypass

- Define the protected boundary explicitly per deployment and integration.
- Do not claim enforcement when a caller retains direct credentials or an alternate path to the same tool.
- Prefer gateway-owned or narrowly scoped downstream credentials; avoid distributing the same powerful credential to the agent.
- For self-hosted environments, document network/credential topology and provide a deployment check for reachable bypass paths.
- Add negative integration tests proving direct calls are denied or are explicitly reported as outside the protected boundary.

### AG-T02 / AG-T04 — Identity, delegation, and least privilege

- Assign stable identities to agents, workloads, users, and tools; do not equate a model name or user-supplied label with authenticated identity.
- Bind delegated authority to a source principal, destination agent, audience, permitted actions/resources, expiry, and delegation depth.
- Apply least privilege at the downstream resource wherever possible, not only by inspecting model-generated arguments.
- Evaluate every invocation against principal, action, resource, tenant, context, and policy version.
- Prefer short-lived, scoped credentials and just-in-time access over shared long-lived credentials.

### AG-T03 — Prompt injection and tool misuse

- Treat model plans and all retrieved/tool-provided content as untrusted data, not policy instructions.
- Enforce authorization on the structured action at the Gateway; never rely on prompt wording as a security boundary.
- Validate tool schemas, argument bounds, resource identifiers, destinations, and output handling.
- Use egress allowlists, operation-specific permissions, rate/cost budgets, and constrained execution.
- Use dry-run or impact previews for high-impact actions where the tool supports them.
- Do not claim that a policy gateway can reliably detect or neutralize all prompt injection.

### AG-T05 / AG-T06 — Human approval and TOCTOU

- An approval request must bind to a canonical digest of the exact action: tenant, agent/principal, tool identity and version, normalized arguments, target resource, relevant policy version, and expiry.
- Approval must be issued by a trusted human-interaction channel. A caller-supplied boolean, text claim, or agent message is insufficient.
- Use a unique, single-use approval transaction/nonce; reject replay and expired approvals.
- Revalidate the policy and relevant resource/credential context immediately before execution.
- If any bound field changes, invalidate the approval and require a new decision.
- Ensure approval is consumed atomically with the transition into execution, with idempotency and concurrency behavior specified.
- Record approver identity/provenance, decision time, request digest, expiry, and policy context without exposing secrets.

### AG-T07 — MCP authorization and confused deputy

For remote/HTTP MCP authorization:
- Follow the current MCP Authorization specification and security considerations.
- Validate issuer, signature, expiry, scopes, and exact audience for every inbound access token.
- Do not accept ID tokens as access tokens.
- Do not forward an inbound MCP access token to an upstream resource; use a separately issued upstream credential with its own audience and scopes.
- Protect authorization-code redirects, client registration, state handles, and token storage.
- Use HTTPS for remote authorization flows and short-lived tokens where supported.
- Keep local stdio mode and remote OAuth mode as distinct deployment profiles with distinct threat assumptions.

### AG-T08 — Tool and integration supply chain

- Register tools with stable identity, source/provenance, version, schema hash, and configured permission profile.
- Require review or explicit policy for tool-server upgrades and schema changes.
- Pin versions or hashes where the packaging ecosystem supports it.
- Isolate untrusted tools and restrict network egress and filesystem access.
- Treat tool output as untrusted and preserve provenance in audit records.

### AG-T09 / AG-T14 — Hybrid policy distribution and outage behavior

- Sign policy bundles and verify signatures before activation.
- Bind bundles to tenant, environment, version, issuer, and validity window.
- Prevent rollback to older versions unless an authorized rollback procedure is recorded.
- Define maximum policy staleness and revocation behavior.
- Maintain last-known-good bundles, but do not assume cached policy is always safe for every action.
- Define explicit offline outcomes by action class: permitted low-risk operations may use a valid cached policy; high-impact actions requiring live approval must defer or fail closed when approval cannot be verified.
- Use durable local audit buffering with bounded storage, backpressure, and retry. Audit synchronization failure must be visible and must not silently erase local evidence.

### AG-T10 / AG-T12 — Audit integrity and secret hygiene

- Separate events for policy decision, approval request, approval decision, execution start, execution completion/failure, and observed external result.
- Use stable correlation IDs and record principal, tool/version, policy version, request digest, decision reason, timestamps, and provenance.
- Never record raw secrets or unrestricted sensitive payloads by default; support redaction and configurable retention.
- Protect audit storage against unauthorized modification; define integrity protection and export verification before making tamper-evidence claims.
- Make missing audit delivery, dropped events, and queue saturation observable.
- `ALLOW` is a policy outcome, not proof of execution. `EXECUTED` must only be recorded after the executor reports completion; external side effects may still require downstream confirmation.

### AG-T11 — Availability and runaway execution

- Apply per-agent, per-tool, per-tenant, and global concurrency/rate/cost budgets.
- Bound argument sizes, execution duration, recursion/delegation depth, retries, and queue lengths.
- Use cancellation, circuit breakers, and backpressure with explicit state transitions.
- Do not let telemetry, Control Plane sync, or a remote policy lookup become an accidental per-call availability dependency.
- Specify safe behavior for gateway crash/restart and interrupted tool execution; never retry non-idempotent actions blindly.

### AG-T13 — Tenant isolation

Before multi-tenant release:
- Include tenant identity in every authorization, storage, cache, approval, secret, and audit key.
- Derive tenant from authenticated context, not request payload alone.
- Test cross-tenant ID substitution, cache poisoning, and confused-deputy scenarios.
- Define key management and administrative separation between tenants.

## 7. Security requirements for the first vertical slice

The first end-to-end MVP should demonstrate:

1. One authenticated agent identity.
2. One gateway that owns or securely mediates access to one MCP tool.
3. One deterministic policy evaluation path with ALLOW, DENY, and REQUIRE_APPROVAL.
4. No direct tool credential available to the agent in the protected deployment.
5. An approval request bound to the exact normalized tool call and single-use transaction.
6. Revalidation immediately before execution.
7. Separate audit events for decision, approval, execution, and result.
8. Actionable user-facing explanations that state whether execution occurred.
9. Negative tests for bypass, spoofed identity, approval forgery, replay, parameter substitution, stale policy, and gateway outage.
10. A reproducible benchmark and a developer onboarding test.

Do not expand to multiple agents, broad tool catalogs, or multi-tenancy until these properties are demonstrated for the single-agent/single-tool slice.

## 8. Adversarial test scenarios

| Test ID | Attack attempt | Expected secure behavior |
|---|---|---|
| AG-AT01 | Call underlying MCP tool directly using agent-side credentials | Denied by deployment boundary, or explicitly marked unprotected; never reported as gateway-enforced |
| AG-AT02 | Supply another agent's ID in request JSON | Authenticated principal wins; mismatched claim is rejected |
| AG-AT03 | Tool output instructs agent to exfiltrate a file | Tool call still undergoes policy; unauthorized destination/action denied |
| AG-AT04 | Use a read-only agent to invoke a write-capable tool method | Denied by downstream scope and gateway policy |
| AG-AT05 | Send `approved=true` or `user_confirmed=true` from an MCP caller | No approval is created or consumed |
| AG-AT06 | Replay a previously consumed approval | Rejected as replay/consumed |
| AG-AT07 | Change tool arguments after approval | Digest mismatch; execution blocked |
| AG-AT08 | Change policy or resource version after approval | Revalidation fails; new approval required where appropriate |
| AG-AT09 | Present a valid token for a different audience | Rejected before tool execution |
| AG-AT10 | Replace a signed policy bundle or activate an older version | Signature/version/rollback checks reject activation |
| AG-AT11 | Disconnect Control Plane during a high-impact approval-required action | Action defers or fails closed; no silent bypass |
| AG-AT12 | Fill audit queue or cause audit sink outage | Local evidence retained within bounded policy; health/degradation visible |
| AG-AT13 | Put API keys in tool output and trigger verbose errors | Secrets redacted; no credential material in logs |
| AG-AT14 | Trigger recursive calls or excessive parallel invocations | Budgets and concurrency limits contain resource use |

## 9. UX requirements that are security requirements

- A block message must state what was blocked, why, whether the tool ran, and a safe next step.
- Approval UI must show the exact action and impact in language a human can review; do not hide material parameters behind a generic "Approve" button.
- Avoid approval prompts for operations already permitted by explicit policy.
- Make gateway health, policy freshness, and audit synchronization state visible without overwhelming the default view.
- Do not offer "disable security" or bypass shortcuts as the standard remediation for a denial.
- Measure false denials, approval frequency, onboarding time, and gateway overhead with real developer workflows.

## 10. Open decisions before Gateway implementation

- Agent identity model: workload identity, API keys, OAuth client credentials, SPIFFE/SPIRE, or combinations.
- Delegation semantics and whether agent-to-agent delegation is in MVP.
- Policy language: constrained native model vs OPA/Rego vs Cedar.
- Exact request canonicalization and approval digest format.
- Tool credential custody and how to prevent direct-path bypass for each integration.
- Policy bundle signing format, trust root, rotation, revocation, and rollback.
- Local audit store, tamper-evidence strategy, retention, and synchronization guarantees.
- Offline policy matrix and policy freshness limits.
- MCP transport/auth profile for local stdio and remote Streamable HTTP.
- Isolation boundary for third-party MCP servers and arbitrary code execution.

## 11. References

- [OWASP Top 10 for Agentic Applications 2026](https://genai.owasp.org/agentic-applications-2026/) — agent goal hijack, tool misuse, identity and privilege abuse, and supply-chain risks.
- [OWASP ASI02: Tool Misuse and Exploitation](https://genai.owasp.org/agentic-applications-2026/asi02-tool-misuse-and-exploitation/) — least agency, action-level approval, enforcement middleware, budgets, ephemeral access, and audit.
- [OWASP ASI03: Identity and Privilege Abuse](https://genai.owasp.org/agentic-applications-2026/asi03-identity-and-privilege-abuse/) — agent identity, delegation chains, inherited credentials, and privilege escalation.
- [MCP Security Best Practices](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/docs/2026-07-28/tutorials/security/security_best_practices.mdx) — confused deputy, state-handle hijacking, and MCP-specific implementation risks.
- [MCP Authorization Security Considerations](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/basic/authorization/security-considerations.mdx) — audience binding, token theft, token passthrough, and authorization-code protection.
- [NIST AI RMF: Generative AI Profile (AI 600-1)](https://www.nist.gov/publications/artificial-intelligence-risk-management-framework-generative-artificial-intelligence) — broader lifecycle risk management context.

