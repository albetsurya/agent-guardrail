# ADR-0012 — Approval attestation trust boundary

**Status:** Accepted for local MVP; cryptographic receipt authority deferred  
**Scope:** Approval provenance for protected state transitions and future governed tool execution

## Context

The current approval flow has three distinct layers:

1. The CLI can collect an explicit confirmation in a TTY.
2. The TypeScript Core owns authorization checks and canonical state mutation.
3. The Rust policy evaluator checks normalized, versioned claims deterministically.

The MCP adapter rejects approval actions. Rust's `ApprovalAttestation` is intentionally deserializable application context; its `source: interactive_cli` field is not proof that a trusted CLI displayed a prompt or that a human accepted it.

A boolean such as `user_confirmed: true`, a caller-selected source enum, or a self-asserted identity must never grant approval. A TTY check is a useful workflow safeguard, but is not cryptographic identity proof and does not defend against a compromised local process.

## Decision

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

This receipt authority is a future design requirement, not part of the current local MVP implementation. The current TTY flow remains a documented workflow safeguard only.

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

## Newly confirmed implementation gap

A review of the current TypeScript Core found that the trust boundary is not yet enforced at the Core API:

- `ProjectStore.approveBrief(userConfirmed: boolean)` forwards the boolean to `ProjectService.approveBrief`.
- `ProjectStore.approveScope(userConfirmed: boolean)` forwards it to `ProjectService.approveScope`.
- `ProjectStore.decideScopeChange(..., userConfirmed: boolean)` forwards it to `AlignmentService.decideScopeChange`.
- Each service currently treats `true` as sufficient confirmation.
- The CLI's normal kickoff path prompts in a TTY before passing `true`, while the MCP adapter rejects its approval actions. These are useful entry-point controls, but they do not protect direct callers of the Core API.

This is a real API-level trust gap even though the Rust evaluator is pure and the MCP adapter blocks its own approval tools. A caller with direct access to `ProjectStore` can currently invoke the approval methods with `true` without going through the CLI prompt.

### Required API migration before receipt implementation

1. Remove caller-controlled boolean confirmation from the public Core approval methods and service contracts.
2. Introduce a Core-owned approval operation that performs the configured interactive confirmation itself (or consumes an opaque, authority-issued approval handle); callers must not be able to construct a successful approval claim by setting fields.
3. Keep MCP approval actions rejected unless a separately authenticated approval channel is designed and implemented.
4. Preserve optimistic revision checks and perform approval state mutation under the existing write lock.
5. Add regression tests proving direct boolean-based approval is no longer expressible/accepted, non-interactive approval fails closed, declined confirmation leaves canonical state unchanged, and the CLI's explicit confirmation path still works.
6. Only after this API boundary is established, add signed or MACed receipts, binding, expiry, revocation, and atomic one-time consumption. Cryptographic receipts must not be used to disguise a still-public boolean trust boundary.

### Trust assumption for the local MVP

An in-process Core operation that reads from the actual process TTY is a workflow boundary, not a defense against arbitrary code execution in the same process or a compromised host. The local MVP must document that limitation. Stronger human identity assurance requires an independently authenticated approval surface or OS-backed identity mechanism; a signed receipt alone only authenticates the issuer.

## Implementation status

The first Core API hardening slice is implemented on branch `feat/core-owned-approval-boundary`:

- Public `ProjectStore` approval methods no longer accept `userConfirmed` booleans.
- Brief and scope approval, plus scope-proposal decisions, acquire the storage write lock before reading the target state and requesting confirmation. The prompt displays the exact current revision and relevant content; the mutation completes under the same lock, preventing cooperating writers from changing the approved state between confirmation and commit.
- The confirmation function reads process-owned `stdin`/`stdout`, requires both streams to be TTYs, and fails closed otherwise.
- The CLI delegates confirmation to Core rather than passing `true` or issuing a duplicate prompt.
- Destructive project reinitialization (`initialize(..., overwrite: true)`) also requires Core-owned terminal confirmation while holding the write lock, preventing MCP/SDK callers from erasing an approved brief or scope as an indirect approval bypass.
- Approved briefs cannot be edited in place through `saveBrief`; the Core service rejects the write instead of silently downgrading the approved record to draft. Approved scopes already reject in-place replacement.
- Core domain tests mock the internal prompt boundary for state-transition and stale-revision cases. Separate integration regressions verify that non-TTY callers cannot approve a brief, scope, or scope proposal, and cannot erase persisted approved scope through destructive overwrite.

This closes the specific caller-controlled boolean path. It does not provide cryptographic proof of human identity, defend against malicious code executing in the same process, or solve multi-user remote approval. Those remain explicit limitations and future work. The branch is awaiting review; no PR has been merged. The follow-up adversarial validation and Step 5 integration are recorded below. CI evidence is commit-specific and must be checked independently before merge.



## Adversarial validation status

The follow-up approval-bypass test slice adds runtime regressions for legacy positional boolean arguments against the current Core API. Those legacy calls are interpreted as revision/note arguments and fail with revision conflicts; they cannot authorize a state transition.

MCP project and scope-guard tool schemas preserve the established Zod behavior of stripping unrecognized input properties. A caller-supplied `user_confirmed: true` is therefore never passed to an action handler. The MCP approval routes then reject approval actions with `APPROVAL_REQUIRED`, and destructive initialization delegates to the Core terminal boundary. Regression tests cover these behaviors over the real stdio MCP transport, including brief approval, scope approval, scope-proposal decisions, and destructive initialization.

The MCP regression suite exercises the registered tools over a real child-process stdio JSON-RPC transport. It attempts caller-supplied `user_confirmed: true` for brief approval, scope approval, scope-proposal decisions, and destructive reinitialization; each is rejected with `APPROVAL_REQUIRED`, and the persisted scope/brief state is checked to remain unchanged. The schema unit tests additionally verify that the unrecognized claim is stripped before action dispatch.

The CLI integration suite verifies that non-TTY approval fails closed and that injected test streams marked as TTY cannot impersonate the Core process-owned terminal. The positive/negative human response path (`y/yes`, `n/no`, blank input, and EOF) is not currently automated in CI because Core deliberately reads the actual process-owned TTY rather than caller-injected streams. The implementation accepts only `y` or `yes`; all other answers and terminal closure fail closed. This is a documented test-coverage limitation, not a claim that those interactive cases have been exercised.

The TypeScript workspace currently exposes the Core package and CLI/MCP adapters; it does not contain a separate TypeScript SDK package. The Rust/NAPI workspace is a distinct adapter/evaluator surface and does not expose the TypeScript project approval methods. Consequently, this step validates the public Core API, CLI, and MCP entry points, but does not claim that a separately published SDK or the NAPI adapter has an approval workflow.


## Step 3 — policy, scope, and approval consistency audit

The consistency review found and corrected two Core/Rust contract mismatches:

1. The Rust evaluator requires an already-approved baseline scope before applying a scope-change proposal. The Core previously allowed an approval decision while the baseline scope was still draft and implicitly promoted that scope to approved. Core now loads the current scope under the write lock and rejects an `approved` proposal decision unless the baseline scope is already approved. Applying a proposal no longer changes the baseline scope's approval status.
2. Rust domain validation bounds proposal deltas to 128 items, rejects blank items, and caps each item at 4096 UTF-8 bytes. The TypeScript `ScopeProposalSchema` now enforces the same limits, including UTF-8 byte length rather than JavaScript character count.

Regression tests cover draft-scope rejection without changing proposal or scope state, successful application after baseline approval, blank and oversized delta rejection, the 128-item bound, and a multibyte UTF-8 boundary case.

### Remaining consistency boundaries

- At the time of this Step 3 review, the Rust evaluator was standalone. Step 5 subsequently integrated it through NAPI-RS into the TypeScript Core alignment service for scope-proposal creation and approved scope-change application only. The evaluator is not a general-purpose tool/action authorization gateway, and Rust `ALLOW` remains policy clearance—not approval authenticity, persistence success, or execution authorization.
- Core applies an approved proposal by writing the proposal record and then the scope record while holding the write lock. Each file write is atomic, but the pair is not a crash-atomic multi-file transaction. A process or host failure between the two writes can leave the proposal and scope out of sync. This remains a durability gap for the adversarial validation and transaction-design work; a write lock alone does not make multiple filesystem renames transactional.
- The Rust contract validates normalized requests, while the Core remains the source of persisted state and human approval. Step 5 implements the integration by building evaluator inputs from freshly loaded canonical Core state under the same mutation boundary and binding the exact proposal and scope revisions. `ALLOW` remains policy clearance only—not proof of approval authenticity or completed execution.


## Step 4 — adversarial validation

The adversarial review identified an idempotency replay weakness in the MCP write wrapper: a previously used key returned its cached result even when a caller reused that key with different parameters. Idempotency records now bind the key to a SHA-256 hash of a recursively key-sorted request payload. An exact retry returns the original result; a changed payload is rejected before the operation executes. Legacy cache entries without a request hash fail closed and require a fresh key.

The MCP stdio regression suite exercises changed-payload key reuse. Core regression tests race two approval attempts for the same pending proposal and verify that exactly one succeeds, the scope delta is applied once, and a completed proposal cannot be approved again. Canonical key sorting also ensures semantically identical JSON objects with different property order produce the same request hash.

The current idempotency store is intentionally bounded to the most recent 200 composite keys. Therefore, changed-payload rejection and exact-retry deduplication are guaranteed only while a key remains retained; after eviction, reuse of that key can execute as a new operation. This is a bounded retry cache, not permanent replay protection. Operations that require durable one-time semantics (especially approvals and security-sensitive external actions) must use a dedicated durable nonce/receipt ledger rather than relying on this cache.

### Adversarial coverage and limits

- **Replay:** covered for MCP idempotency-key reuse with changed parameters and for repeated scope-proposal decisions.
- **TOCTOU / concurrent mutation:** the proposal decision path reads the current proposal and scope, obtains Core terminal approval, and commits while retaining the same cross-process write lock. The concurrency regressions verify serialized duplicate approval attempts and hold a competing Core write while the human approval prompt is pending, proving that the approved proposal snapshot cannot be changed by a cooperating writer between prompt and commit. This only coordinates cooperating AgentGuardrail writers; it does not defend against hostile same-user filesystem mutation.
- **Parameter manipulation:** MCP decision routes remain unable to approve or apply a proposal. The Core applies the persisted proposal delta rather than accepting a caller-supplied delta at decision time. The Rust evaluator is wired into scope-proposal creation and approved application as a pure policy consistency check; its `ALLOW` result must not be treated as an approval receipt or execution authorization.
- **Privilege escalation:** the existing Core/MCP boundary rejects caller-supplied approval claims and does not expose approval through MCP. This is workflow authorization, not OS-level identity isolation.
- **Crash consistency:** not closed in this step. Scope proposal and scope state are still two separately atomic file writes, so a process crash between them can leave inconsistent records. A journaled/recoverable transaction or a single atomic aggregate record is required before claiming crash-atomicity.
- **Hostile filesystem races:** path-based Node.js checks and the cooperative lock do not eliminate races against another process running as the same OS user. The product remains explicitly not an OS sandbox.

No claim is made that replay protection, cryptographic human identity, remote approval, crash-atomic multi-file transactions, or universal execution enforcement is solved by this step.


## Step 5 — Rust policy evaluator in the Core decision path

The NAPI-RS binding and strict TypeScript adapter are now connected to the Core alignment service for two operations: scope-proposal creation and approved scope-change application.

Core remains the trusted application boundary:
- It loads the current scope and proposal from canonical storage while holding the existing write lock.
- It constructs normalized, versioned evaluator input from those persisted records; callers do not supply evaluator state or approval fields.
- For an approved transition, Core obtains process-owned TTY confirmation before constructing the consistency-only `ApprovalAttestation` internally.
- Rust evaluates the exact proposal ID/revision and scope version. Core verifies the response contract/policy versions, outcome, scope version, and proposal ID before writing canonical state.
- Native load errors, malformed responses, version mismatches, policy denials, and `REQUIRE_APPROVAL` fail closed. There is no JavaScript policy fallback.
- Core remains solely responsible for approval workflow, locking, persistence, and audit. Rust `ALLOW` is policy clearance only.

Regression coverage verifies that policy denial, mismatched response context, and terminal approval denial leave the pending proposal and scope unchanged. The NAPI smoke test exercises approved application context, missing approval, stale proposal revision, and stale scope revision through the compiled native module.

This integration does not add cryptographic human identity proof, crash-atomic multi-file persistence, general tool/action classification, or external execution enforcement. Generic action evaluation remains fail-closed under contract v1. The two-file proposal/scope write remains a documented crash-consistency gap.
