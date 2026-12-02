# AgentGuardrail Rust Policy Engine — PRD

**Status:** Approved architecture baseline / M1 domain foundation CI-verified; M2 pure evaluator CI-verified; M3 NAPI binding and TypeScript adapter implemented, CI verification pending  
**Version:** 0.1.0  
**Parent product:** AgentGuardrail 0.1.3  
**Target:** Rust policy evaluator integrated into the existing TypeScript monorepo

## 1. Product decision

Build a deterministic Rust policy evaluator as an adjunct to the existing AgentGuardrail product. This is not a rewrite of AgentGuardrail and does not replace the TypeScript Core, CLI, MCP server, or local filesystem store.

**Product principle:** AI agents may propose actions and scope changes; only the existing explicit human approval workflow may authorize protected state transitions.

## 2. Current product context

The existing product already provides:
- Project brief and approved MVP scope.
- Scope-change proposals and explicit approval/rejection.
- Tasks, milestones, decisions, verification evidence, and session handoffs.
- Local-first JSON/Markdown state under `.agentguardrail/`.
- A TypeScript CLI (`agent-guard`) and MCP stdio server.
- Host-specific skills and best-effort hooks.

The Rust engine adds a deterministic evaluation boundary to this workflow. It does not introduce a second project state store.

## 3. Problem

The current workflow core contains useful validation and state-transition rules, but its policy evaluation logic is embedded in TypeScript services and depends on caller-supplied structured classifications. We want a small, testable, language-independent policy core that can be reused by the TypeScript CLI and MCP server and can later support other adapters.

## 4. Goals

1. Evaluate normalized, structured action and scope-transition requests deterministically.
2. Validate policy invariants and protected state transitions.
3. Return stable machine-readable outcomes and reason codes.
4. Preserve compatibility with existing TypeScript contracts and persisted JSON.
5. Integrate with Node.js through NAPI-RS.
6. Keep the engine pure, local, testable, and independently benchmarkable.

## 5. Non-goals and limitations

The engine will not:
- Replace the existing TypeScript Core or its storage implementation.
- Own project state, approvals, audit persistence, or filesystem access.
- Infer the semantic meaning of arbitrary natural-language requests.
- Act as an AI agent, model router, or autonomous product owner.
- Intercept arbitrary file edits, shell commands, Git operations, or deployment actions.
- Claim to be an OS sandbox or universal security boundary.
- Automatically approve scope changes.
- Add a web dashboard or a second standalone CLI.
- Add a database or network service.

Semantic classification remains an agent-assisted step. The Rust engine validates the structured proposal and its policy invariants; it cannot prove that an agent's description of an action is truthful.

## 6. Users

- Existing AgentGuardrail users who want consistent policy decisions.
- Developers integrating AgentGuardrail through the CLI or MCP server.
- Contributors extending policy rules and test fixtures.

## 7. Functional requirements

### FR-01 — Versioned input contract
Accept a versioned, normalized JSON action envelope containing the operation, project/scope context, relevant resource identifiers, proposed delta, and expected revisions where applicable.

### FR-02 — Deterministic evaluation
For equivalent normalized inputs and policy version, return the same decision outcome, reason code, and explanation key. Generated IDs and timestamps belong to the TypeScript orchestration layer, not the pure evaluator.

### FR-03 — Scope invariants
Reject direct replacement of an approved scope. A proposed scope delta must remain a proposal until the existing approval workflow records an explicit human decision.

### FR-04 — Approval preconditions
Reject missing, false, malformed, stale, or mismatched approval context for protected transitions. Treat the current `user_confirmed` value as an application-level attestation only; do not claim cryptographic proof of a human identity or interaction.

### FR-05 — Revision checks
Detect stale scope/proposal revisions when revision values are supplied. Return a stable conflict reason rather than silently applying stale state.

### FR-06 — Explainable result
Return a versioned result with:
- `outcome`: `ALLOW`, `DENY`, `REQUIRE_APPROVAL`, or `INVALID`.
- `reason_code`: stable machine-readable identifier.
- `explanation_key`: stable message key.
- `policy_version` and `contract_version`.
- Optional references to the affected scope/proposal and expected revisions.

`ALLOW` means only that the submitted operation passes the evaluated policy rules. It does not mean the action was executed or that an external host enforced the result.

### FR-07 — Node integration
Expose the evaluator through a small NAPI-RS binding and a typed TypeScript Core adapter. The CLI and MCP server continue to call the same application services; production service routing remains gated on the subsequent integration and golden-fixture phase.

### FR-08 — Compatibility
Preserve the existing `.agentguardrail/` data format and public TypeScript package behavior. Any contract change requires explicit versioning and tests.

## 7A. M2 evaluator behavior

The initial `ag-policy` crate evaluates the structured scope/proposal transitions represented by the v1 domain contract:

- Creating a scope-change proposal may return `ALLOW` regardless of scope status; this records a proposal only and never applies its delta.
- Applying a proposal to an approved scope returns `REQUIRE_APPROVAL` until matching approval context is supplied.
- Applying a change requires a pending proposal and a matching approval attestation whose declared decision, source, proposal ID/revision, and scope version are consistent.
- Rejected/deferred/non-pending proposals, stale expected revisions, and mismatched approval context are denied.
- Unsupported contract/policy versions and malformed inputs return `INVALID`.
- Generic action evaluation returns `INVALID` until the contract carries a structured action classification; the evaluator does not guess whether natural-language work is in scope.

An approval attestation is a caller-supplied consistency record, not proof of a human. `ALLOW` is never sufficient by itself to authorize persistence or execute an action. The TypeScript Core must obtain the human decision through its trusted workflow and remains the only component that mutates canonical state.

## 8. Non-functional requirements

- Pure policy evaluation: no filesystem, network, environment-variable, or clock access.
- Rust stable toolchain.
- Strict input validation and bounded payload sizes.
- No panics across the Node native boundary; convert errors to structured results.
- Cross-platform build and test coverage for supported Node platforms.
- Deterministic golden fixtures shared by Rust and TypeScript integration tests.
- Clear diagnostics when the native module is unavailable; no silent fallback that masks native failures.

## 9. User workflow

1. Agent proposes a structured action or scope delta.
2. Existing TypeScript Core loads canonical project state.
3. TypeScript adapter normalizes the input and calls the Rust evaluator.
4. Rust returns a policy decision and reason code.
5. TypeScript Core presents or records the result.
6. If approval is required, the existing human approval workflow asks the user and records the decision.
7. TypeScript Core persists approved state and relevant history.
8. CLI and MCP expose the same result through their existing interfaces.

## 10. MVP scope

- Rust workspace and domain contracts.
- Pure policy evaluator for approved-scope and proposal transition invariants.
- Versioned JSON request/response contract.
- NAPI-RS Node binding.
- TypeScript Core adapter.
- CLI diagnostic command under the existing `agent-guard` binary.
- Shared golden fixtures and adversarial tests.
- Rust formatting, lint, test, build, and Node integration CI.
- Architecture, security, and usage documentation.

## 11. Acceptance criteria

- Approved scope cannot be directly replaced through the evaluator.
- Scope changes remain proposals until the existing approval operation is explicitly invoked.
- Agent-originated or missing approval context never satisfies the human-approval precondition.
- Stale revisions are rejected.
- Malformed or unsupported contract versions return `INVALID`.
- Equivalent normalized inputs produce equivalent decisions.
- Rust unit and adversarial tests pass.
- Node binding tests pass on the supported CI matrix.
- Existing TypeScript tests and CLI/MCP smoke tests remain green.
- No existing project state schema is silently migrated.
- Documentation clearly states that this is not a universal execution sandbox.

## 12. Success measures

- Shared golden fixtures pass in Rust and TypeScript integration.
- No regression in existing Core, CLI, or MCP tests.
- Reproducible benchmark results are published without unsupported speed claims.
- Contributors can add a policy rule with a focused test and documented reason code.

## 13. Release plan

- **0.1.0-alpha:** Rust domain types and pure evaluator.
- **0.1.0-beta:** NAPI binding and TypeScript adapter behind an explicit integration boundary.
- **0.1.x:** CLI diagnostics, compatibility tests, and supported platform packages.
- **1.0.0:** Stable contract, documented support matrix, and reproducible benchmark baseline.
