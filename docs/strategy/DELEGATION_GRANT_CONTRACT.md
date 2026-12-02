# Delegation Grant Contract

**Status:** Proposed design for review; not an implementation or accepted ADR  
**Date:** 2026-12-02  
**Scope:** First AgentGuardrail Gateway vertical slice; one direct human-to-agent delegation hop

## 1. Problem and security boundary

The Cedar/OPA spike currently passes a caller-provided `delegation.subject.id`. That field is only test data. It is not evidence that the human exists, that the agent was delegated authority, or that the delegation is still valid.

Production must not accept delegation identity or scope from ordinary MCP tool arguments. The Gateway must derive:
- the agent principal from an authenticated workload identity;
- the human subject and grant from a trusted delegation credential or trusted delegation service;
- tenant, audience, and policy context from Gateway configuration and authenticated identity state.

A caller-supplied `delegation`, `user_id`, `tenant_id`, `role`, or `is_admin` field is never proof of authority.

## 2. Proposed MVP grant profile

Use an issuer-signed compact JWT/JWS as the initial wire-format candidate, with a narrow AgentGuardrail profile. The exact algorithm and key-management implementation remain an ADR decision after library and operational review.

Required protected header:
- `typ`: fixed profile media type, e.g. `ag-delegation+jwt`;
- `alg`: explicit allowlisted asymmetric algorithm; reject `none` and algorithm substitution;
- `kid`: key identifier resolved only against the configured issuer's trusted key set.

Required claims:
- `iss`: configured, trusted delegation issuer;
- `aud`: exact AgentGuardrail Gateway/Data Plane audience;
- `sub`: delegated human subject identifier;
- `act.sub`: exact authenticated agent/workload principal identifier;
- `tenant`: tenant identifier;
- `jti`: globally unique grant identifier, used for revocation and audit correlation;
- `iat`, `nbf`, `exp`: issuance, not-before, and expiry times;
- `scope`: non-empty list of typed action/resource grants, not free-form natural language;
- `grant_version`: profile version for strict parsing and future migration.

Optional claims may include an authentication assurance level and a proof-of-possession confirmation key (`cnf`). Unknown claims are ignored only if the profile explicitly allows them; otherwise reject unknown fields. The first profile should be strict and versioned.

### Scope representation

Each scope item must identify:
- canonical action namespace and operation;
- canonical resource type and resource identifier or a narrowly defined typed selector;
- optional bounded conditions supported by the policy model.

No implicit wildcards. No scope expansion by role names, tool descriptions, natural-language text, or caller-provided risk labels. Unknown action/resource versions are invalid.

## 3. Issuer and key trust

The Gateway maintains an explicit allowlist mapping issuer IDs to trusted verification keys and permitted audiences/tenants. A grant cannot introduce its own trust anchor.

- Resolve `kid` only inside the configured issuer key set.
- Reject untrusted `iss`, wrong `aud`, unknown `kid`, unsupported algorithms, invalid signatures, malformed claims, and invalid time windows.
- Do not follow token-supplied `jku`, `x5u`, or arbitrary key URLs.
- Define key rotation overlap and emergency key revocation.
- Cache keys only within a bounded freshness window; unknown or stale key state fails closed for protected actions.
- Never log raw grants, bearer tokens, or private key material.

The issuer authenticates the human subject and authorizes the act of delegation before signing. The Gateway authenticates the agent independently and requires the grant's `act.sub` to match that authenticated principal exactly.

## 4. Authorization semantics

A valid grant is necessary but not sufficient. For a delegated request, the effective permission is the intersection of:

1. the authenticated agent's current permissions;
2. the human subject's current permissions in the relevant tenant;
3. the grant's action/resource scope;
4. mandatory platform and organization policy.

Every layer must permit the exact normalized request. A grant must never elevate the agent or human above their own authority. Explicit deny at any mandatory layer wins; no permit means deny by default.

For a request without delegation, evaluate only the authenticated agent's own service permissions and applicable organization policy.

MVP accepts exactly one human subject and one agent actor. Reject nested `act` chains, service subjects, multiple subjects, unknown delegation fields, and attempts to pass a second delegation in tool parameters.

## 5. Delivery to the Gateway

Preferred path:
1. Workload authentication establishes the agent principal.
2. A trusted host/authentication adapter obtains the delegation grant from the approved issuer or delegation service.
3. The adapter passes the grant to the Gateway over an authenticated channel.
4. The Gateway validates the grant and stores only the minimum verified claims needed for the request.

The grant must not be supplied as an ordinary tool argument, prompt string, resource metadata, or arbitrary MCP client annotation. Do not let the agent mint or self-assert the human subject.

A bearer grant can be stolen and replayed during its validity window. Prefer sender-constrained proof-of-possession (for example, `cnf` bound to the authenticated workload key) if the chosen transport and SDKs can support it without unsafe key sharing. If MVP uses bearer grants, document that risk, require short expiry, and protect the delivery channel. Do not claim replay resistance merely because a `jti` exists.

## 6. Expiry, revocation, and replay

- Use a short, configurable maximum lifetime; the issuer cannot exceed the Gateway's configured maximum.
- Check `nbf` and `exp` using trusted Gateway time with a small, explicit clock-skew allowance.
- `jti` identifies a grant for revocation and audit; it is not automatically single-use. A grant may authorize multiple requests within its scope and lifetime.
- Revocation must be checked against a trusted, versioned source: online introspection for connected mode or a signed revocation snapshot for explicitly configured offline mode.
- Define a maximum revocation-data age. If it is exceeded, high-impact delegated actions fail closed.
- Revoking a grant invalidates new requests and any pending approvals bound to that grant/version.
- Prevent token substitution across tenant, agent, audience, action, resource, or environment.
- Distinguish grant reuse from replay of an approval/execution request. Approval remains one-time and bound to the exact canonical request digest.

Offline behavior must be explicit. A stale or unavailable revocation source must never silently become permissive.

## 7. Approval binding

If policy returns `REQUIRE_APPROVAL`, the approval transaction must bind:
- grant `iss`, `jti`, and grant/profile version;
- authenticated agent and delegated human subject;
- tenant, action/tool version, canonical resource, and canonical argument digest;
- policy bundle/version, expiry, approver identity, and immutable request ID.

Immediately before dispatch, revalidate grant expiry/revocation, agent identity, policy version, and request digest. Atomically consume the approval transaction once. Do not consume the delegation grant itself unless a future use case explicitly defines one-shot delegation.

## 8. Audit events

Record identifiers and outcomes, not secrets:
- issuer ID and grant ID (`jti`);
- authenticated agent principal and delegated subject IDs;
- tenant, audience, grant scope reference/version;
- signature/key ID verification result;
- expiry/revocation result and revocation snapshot version;
- policy decision and reason code;
- approval request/decision, execution intent, and execution result as separate events.

Never store raw JWTs, signing keys, unnecessary personal data, or raw sensitive tool arguments in ordinary audit logs.

## 9. Required adversarial acceptance tests

1. Caller-supplied subject ID without a verified grant is rejected.
2. Grant issuer not in the Gateway allowlist is rejected.
3. Invalid signature, unsupported algorithm, unknown key ID, and token-supplied key URL are rejected.
4. Wrong audience, tenant, agent actor, or subject type is rejected.
5. Expired, not-yet-valid, malformed, or overlong grant is rejected.
6. Scope does not cover exact action/resource -> DENY.
7. Agent permission absent -> DENY even if grant scope permits.
8. Human permission absent -> DENY even if agent and grant scope permit.
9. Explicit deny in any mandatory policy layer overrides permits.
10. Nested delegation, multiple subjects, or unknown scope forms are rejected.
11. Revoked grant and stale revocation state follow the configured fail-closed behavior.
12. Grant substitution across agent/tenant/resource is rejected.
13. Pending approval is invalidated by grant revocation or version change.
14. Reused grant within its valid scope is distinguished from replayed/consumed approval.
15. Caller-supplied identity, role, tenant, or approval booleans cannot override verified Gateway context.

## 10. Decisions still open

This proposal does not settle:
- JWT/JWS algorithm and concrete Rust validation library;
- issuer onboarding and key distribution/rotation protocol;
- bearer versus sender-constrained proof-of-possession for MVP;
- online introspection versus signed local revocation snapshots;
- canonical action/resource scope schema and versioning;
- trusted subject-permission source and freshness guarantees;
- audit retention and privacy policy.

Resolve these in a focused ADR before implementation. Do not extend the Cedar/OPA spike with fake issuer, expiry, or revocation fields and call that grant verification.

## 11. Relationship to existing design

This proposal refines the delegation requirements in `docs/strategy/AUTHORIZATION_MODEL.md`. It remains proposed and does not modify runtime behavior. The Cedar/OPA delegation fixture remains a deliberately narrow policy-parity test until a real issuer and verifier contract is accepted.
