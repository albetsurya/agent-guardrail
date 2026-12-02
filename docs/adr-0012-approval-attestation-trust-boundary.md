# ADR-0012 — Approval attestation trust boundary

**Status:** Proposed  
**Scope:** Approval provenance for protected state transitions and future governed tool execution

## Context

The current approval flow has three distinct layers:

1. The CLI can collect an explicit confirmation in a TTY.
2. The TypeScript Core owns authorization checks and canonical state mutation.
3. The Rust policy evaluator checks normalized, versioned claims deterministically.

The MCP adapter rejects approval actions. Rust's `ApprovalAttestation` is intentionally deserializable application context; its `source: interactive_cli` field is not proof that a trusted CLI displayed a prompt or that a human accepted it.

A boolean such as `user_confirmed: true`, a caller-selected source enum, or a self-asserted identity must never grant approval. A TTY check is a useful workflow safeguard, but is not cryptographic identity proof and does not defend against a compromised local process.

## Decision proposal

Keep policy evaluation pure and move approval authenticity, expiry, revocation, and one-time consumption to a trusted, stateful approval boundary owned by the TypeScript Core initially.

### Trust zones

- **Untrusted callers:** MCP clients, agents, SDK callers, request JSON, and any caller-controlled metadata. They may request approval but cannot assert that approval occurred.
- **Human interaction surface:** the interactive CLI in the current MVP. It obtains an explicit response and passes the result to a Core-owned approval operation. TTY presence alone is not an identity guarantee.
- **Trusted approval authority:** the Core approval service. It creates and validates approval receipts only after the configured trusted interaction flow. It owns expiry, revocation, replay prevention, and atomic consumption.
- **Pure Rust evaluator:** receives normalized policy facts and, where needed, validated immutable approval claims from the trusted Core boundary. It does not validate signatures against ambient secrets, read a clock, access a nonce store, or decide whether a human was present.

### Approval receipt contract

A future receipt must be issued by the trusted approval authority, not constructed from caller-supplied fields. It must bind at least:

- issuer and audience;
- stable approval/request identifier and one-time nonce;
- authenticated principal or explicitly configured local-user identity;
- action class and exact operation/tool identifier;
- canonical target resource;
- hash of canonical, normalized parameters (including schema/normalization version);
- policy bundle/version and relevant policy-context hash;
- proposal/scope revision or equivalent state version;
- decision;
- issued-at and expiry;
- receipt format/version.

The authority must reject unknown issuers/audiences, invalid signatures or MACs, expired/revoked receipts, mismatched bindings, and stale policy/state context. Canonicalization must be deterministic and versioned; hashing raw, non-canonical JSON is not sufficient.

A cryptographically signed receipt is not, by itself, proof of a human. It proves that the configured issuer issued the receipt. The issuer must only issue after a trusted human-interaction flow. On a local-only deployment, the trust assumption is the integrity of the local CLI process and OS user session; document this limitation rather than overstating identity assurance.

### Consumption and execution

- Validate and consume the receipt atomically at the stateful Core/Gateway boundary. Concurrent attempts must not both succeed.
- Bind consumption to the exact action and canonical parameters that were approved. Any changed parameter, target, principal, policy context, or relevant revision requires a new approval.
- Do not allow an approval receipt to be replayed for another request or tool.
- For governed tool execution, the Gateway must mediate the actual execution path. A policy `ALLOW` or valid approval receipt does not prove that an external side effect occurred.
- Record separate audit events for policy decision, approval request, approval decision/receipt issuance, receipt consumption, execution start/result, and externally observed side effect where available.
- If a required trusted approval authority or replay store is unavailable, sensitive actions fail closed or remain deferred. Never downgrade to a caller boolean.

### Rust contract implications

The existing `ApprovalAttestation` remains a consistency-only DTO for the current M2 evaluator and must not be named or documented as cryptographic proof. Before any production authorization path consumes it, introduce a distinct type for claims validated by the trusted boundary (for example, `ValidatedApprovalClaims`). Keep its construction private to the trusted adapter where feasible.

Do not put wall-clock expiry checks, signature key loading, persistent nonce storage, or one-time consumption inside `ag-policy`. The evaluator remains deterministic and side-effect-free.

## Required security tests before implementation is considered complete

1. Caller-supplied `user_confirmed: true` cannot approve.
2. Caller cannot choose a trusted issuer, principal, audience, or receipt source.
3. Forged, malformed, wrong-key, wrong-issuer, and wrong-audience receipts are rejected.
4. A receipt bound to another action, tool, principal, resource, parameter hash, policy context, or revision is rejected.
5. Expired, revoked, and stale-context receipts are rejected.
6. Receipt replay is rejected, including concurrent double-consumption attempts.
7. Approval is invalidated when the relevant policy or state version changes.
8. Cancellation and denial cannot be converted into approval by a later caller request.
9. Approval-service/replay-store unavailability fails closed for protected actions.
10. No execution path can bypass the Gateway for actions advertised as governed.
11. Audit records distinguish policy outcome, approval outcome, execution, and observed side effects.

## Consequences

- The M2 Rust evaluator remains useful without pretending to authenticate a human.
- The TypeScript Core remains the initial authority for approval and persistence.
- A future hybrid deployment may move the authority behind a remote control plane, but the self-hosted data plane must verify signed policy/approval material and define explicit offline behavior.
- This proposal does not authorize a new cryptographic dependency, remote approval service, or change to the public MCP contract. Those require a separate implementation review and dependency decision.
