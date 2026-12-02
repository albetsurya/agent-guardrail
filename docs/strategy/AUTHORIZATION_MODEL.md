# AgentGuardrail Authorization Model

**Status:** Proposed design for review  
**Date:** 2026-12-02  
**Scope:** First protected Gateway vertical slice. This is not an implementation claim or accepted ADR.

## 1. Recommendation

Use **ABAC as the authorization decision model**, with **RBAC as a policy-authoring convenience**. Decisions evaluate authenticated identity, delegated authority, action, target resource, tenant, and request context. Roles group permissions for ease of administration; a role is never proof of identity or a complete authorization decision.

Do not commit to a custom general-purpose policy language yet. Keep the current Rust ag-policy scope-change evaluator separate from the future Gateway authorization engine. Prototype Cedar first, compare OPA/Rego and a constrained native model, then decide through an ADR.

## 2. Identity and delegation

The primary principal is the authenticated workload/agent identity established at the Gateway boundary. Never accept agent_id, user_id, role, tenant_id, or is_admin from tool arguments as proof of identity. The model name, prompt, display name, MCP client label, or user-supplied metadata is not an identity credential.

When an agent acts for a human, preserve both identities:
- principal: authenticated agent/workload identity;
- delegation.subject: human or upstream service represented by the agent.

A verifiable delegation must bind issuer, audience, source principal, subject, tenant, permitted actions/resources, expiry, delegation ID/depth, and revocation/version state. Default authorization is the **intersection of authority**: the action must be permitted for the agent, permitted by the subject's delegated authority, and permitted by organization/resource policy. Delegation never increases either party's authority.

For the first MVP, support one direct delegation hop only. Reject nested delegation until explicit semantics and tests exist. Without a delegated subject, authorize the workload under its own service permissions.

Record authentication method and assurance level in trusted context. A local development identity must be clearly labelled and must not be presented as production-grade remote identity.

## 3. Canonical authorization request

Use a versioned typed request, not natural-language tool descriptions. It must contain:
- contract version and tenant;
- authenticated principal reference;
- optional delegation and subject reference;
- canonical action namespace and operation;
- stable tool/server identity and tool version;
- canonical target resource;
- normalized arguments and argument digest;
- trusted request context (authentication method, environment, bounded risk signals);
- policy bundle ID and version.

Do not place secrets, raw access tokens, or unnecessary personal data in the request or audit event. Compute the digest from a documented canonical serialization, not arbitrary JSON stringification.

Before evaluation:
1. validate tool/action against a registered, versioned schema;
2. reject unknown fields unless explicitly allowed by that schema;
3. normalize types, defaults, identifiers, and target resource;
4. canonicalize arguments deterministically;
5. compute a cryptographic digest over the canonical action envelope;
6. bind tenant and principal from trusted Gateway state.

Ambiguous normalization or schema disagreement returns INVALID or DENY; never guess.

## 4. Outcomes and policy combination

| Outcome | Meaning | Gateway behavior |
|---|---|---|
| ALLOW | All applicable authorization policies permit the request | Continue to execution checks; does not mean executed |
| DENY | A policy or mandatory security constraint rejects the request | Do not execute |
| REQUIRE_APPROVAL | Policy requires a valid approval transaction | Create/return approval request; do not execute |
| INVALID | Request, identity context, schema, or policy input is invalid | Do not execute; explain the invalid contract |

Approval is a separate trusted state transition. A policy engine must never return ALLOW because a caller supplied an approval flag.

Proposed safe baseline:
- explicit deny overrides any permit;
- no matching permit means deny by default;
- malformed policy/input or evaluation error fails closed;
- mandatory platform constraints cannot be overridden by tenant policies;
- precedence and scope inheritance are deterministic and documented.

Avoid ambiguous last-rule-wins behavior.

## 5. Human approval transaction

Approval is an immutable transaction, not a boolean on a tool call. Bind it to:
- tenant, authenticated agent, delegated subject and delegation ID;
- action/tool identity and tool version;
- canonical target resource and canonical argument digest;
- policy bundle/version and relevant identity/delegation version;
- risk classification and impact summary;
- request ID, nonce, creation time and expiry;
- authenticated approver identity/evidence and final decision.

Lifecycle:
1. Gateway authenticates and normalizes the request.
2. Policy returns REQUIRE_APPROVAL; Gateway stores an immutable request and digest.
3. A separate human-facing surface authenticates the approver and displays exact action, target, parameter summary, requesting agent, impact, and expiry.
4. Approval authority records the decision against the immutable request ID/digest.
5. Gateway receives an integrity-protected attestation from that authority.
6. Immediately before execution, Gateway revalidates principal, delegation, policy version, digest, expiry, target, and approval state.
7. Gateway atomically consumes the one-time approval and records execution intent before dispatch.
8. Gateway dispatches the exact canonical request and records the result separately.

The agent, MCP caller, or tool server cannot create valid approval by setting approved=true, user_confirmed=true, or fabricating an attestation.

Replay and TOCTOU controls:
- one-time approval IDs/nonces; reject reuse;
- short expiry, checked by trusted runtime/service rather than caller clock;
- exact canonical digest comparison before dispatch;
- revalidate policy and delegation versions at execution;
- policy/delegation changes invalidate outstanding approvals unless an explicit reviewed rule says otherwise;
- bind idempotency key to approval transaction and execution request;
- persist PENDING -> APPROVED -> CONSUMED with atomic single-consumer semantics;
- never substitute changed arguments, targets, tool versions, or identities after approval.

Exactly-once external side effects cannot be guaranteed when downstream tools lack idempotency or transactional execution. Record this limitation and distinguish dispatch attempts from confirmed outcomes.

## 6. Tool/resource authorization and Gateway boundary

A tool name alone is not a resource boundary. Register each tool with stable ID, owning server identity, protocol/endpoint, schema/version and integrity metadata, operations, downstream credential mode/scope, resource mapping, data classification, risk metadata, timeout, rate and output limits.

Authorize both operation and concrete target. For example, file.delete is incomplete without canonical file identity and tenant. Do not infer risk solely from tool names or descriptions; risk metadata must be registered/versioned and combined with request-specific policy.

The Gateway is the Policy Enforcement Point (PEP); the evaluator is the Policy Decision Point (PDP). They may share one process in MVP. For enforceable deployment:
- agent must not possess the same powerful downstream credentials as Gateway;
- downstream tools accept Gateway-held/mediated credentials, or network/host policy prevents direct bypass;
- test and document direct bypass paths;
- if bypass cannot be prevented, mark the tool as NOT FULLY PROTECTED.

Never claim enforcement for calls that do not traverse the Gateway.

## 7. Hybrid and outage behavior

- Data Plane evaluates locally using authenticated, signed, versioned policy bundles.
- Verify signature, issuer, audience, tenant, version, validity window, and rollback protection.
- Make bundle freshness and revocation behavior explicit and measurable.
- Control Plane is not required for every low-risk local decision.
- High-impact actions requiring live human approval do not proceed if approval authority is unreachable.
- Missing, invalid, expired-beyond-grace, or rolled-back policy bundles fail closed for protected actions.
- Audit events are durably queued locally and synchronized later; sync failure is visible.
- Offline modes are explicit per policy; never silently switch to permissive behavior.

MVP starts with one local Data Plane and one policy source. Multi-region distribution and sophisticated revocation propagation are deferred.

## 8. Policy engine options

| Option | Strengths | Costs / risks | Position |
|---|---|---|---|
| Cedar | Structured principal/action/resource/context model; schema validation; explicit permit/forbid semantics; authorization-focused | Validate Rust integration, lifecycle, diagnostics and operations | Prototype first |
| OPA/Rego | Mature general-purpose policy-as-code; broad integrations; decision/enforcement separation | Rego learning curve; runtime/deployment and distribution choices; operational burden | Compare, not default |
| Constrained native model | Tight Rust integration; small surface; deterministic contracts | Risk of inventing and maintaining a policy language; weaker ecosystem/tooling | Only if needs stay narrow |

Cedar's PARC model maps naturally to agent authorization and its guidance distinguishes agent principal from on-behalf-of user context. OPA explicitly separates policy decision from enforcement. These are design inputs, not evidence of existing integration.

Selection gates:
1. implement equivalent policies in at least two candidates;
2. test explicit deny, default deny, missing attributes, malformed input, and evaluation errors;
3. benchmark realistic policy sets and request sizes;
4. test schema validation and diagnostics;
5. test determinism and version compatibility;
6. evaluate Rust embedding, binary size, build complexity, license, and maintenance;
7. adversarially test tenant isolation, delegation, target confusion, and stale policy;
8. test authoring experience with independent developers.

## 9. MVP scope and acceptance tests

First protected slice:
- one authenticated agent and tenant;
- one optional direct human delegation;
- one Gateway process and one registered MCP tool;
- one action/resource model and local policy evaluation;
- ALLOW, DENY, REQUIRE_APPROVAL, INVALID;
- separate human approval authority/surface;
- exact-request approval binding and one-time consumption;
- Gateway-owned downstream credential or equivalent bypass prevention;
- distinct policy, approval, execution-intent, and execution-result audit events.

Minimum adversarial tests:
1. Caller-supplied identity/tenant/role cannot impersonate another principal.
2. Agent cannot grant itself delegation or extend delegated scope.
3. Agent permission cannot bypass subject's delegated limits, or vice versa.
4. Unknown tool, action, resource, or schema version is not allowed.
5. Changed arguments after approval invalidate approval.
6. Changed target, tenant, tool version, agent, subject, or policy version invalidates approval.
7. Expired, forged, replayed, or concurrently consumed approval is rejected.
8. Direct downstream call without Gateway credentials is denied or explicitly outside protected boundary.
9. Policy error, malformed policy, missing required attributes, and stale bundle fail closed.
10. Control Plane outage never converts approval-required action into allowed action.
11. Execution failure is not logged as successful execution.
12. Successful dispatch is not represented as proof of external side effect without verifiable evidence.

## 10. Open decisions

These remain unresolved and require explicit ADR review:
- Cedar vs OPA vs constrained native policy model;
- remote agent authentication and local development identity;
- delegation token format and issuer trust;
- approval authority deployment and attestation format;
- canonical JSON/CBOR representation and digest versioning;
- bundle signing, key rotation, rollback and revocation;
- execution ledger/idempotency for non-transactional tools;
- exact MCP transport/authentication modes for MVP.

## 11. References

- Cedar authorization: https://docs.cedarpolicy.com/auth/authorization.html
- Cedar agents acting on behalf of a principal: https://docs.cedarpolicy.com/bestpractices/bp-using-the-context.html
- Cedar authorization patterns: https://docs.cedarpolicy.com/bestpractices/bp-authorization-patterns.html
- Open Policy Agent: https://www.openpolicyagent.org/docs
- MCP Authorization (2025-11-25): https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2025-11-25/basic/authorization.mdx
- MCP Authorization Security Considerations: https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/basic/authorization/security-considerations.mdx
