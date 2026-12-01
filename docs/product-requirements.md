# Product Requirements — AgentGuardrail

## 1. Product summary

AgentGuardrail is a lightweight project-direction tool for people who use AI coding agents to build apps from natural-language ideas. Its primary job is to prevent project drift: agents starting to code before the goal is understood, adding unrelated features, losing decisions between sessions, or declaring work complete without checking it.

## 2. Target users

### Primary
- Vibe coders and first-time builders who can describe what they want but may not know how to structure software work.
- Solo founders and creators building MVPs with coding agents.
- Developers switching between multiple coding agents.

### Secondary
- Professional developers who want a small, repo-local source of truth for scope, decisions, next actions and verification.

## 3. Problem statement

Users often ask an AI agent to build a broad idea. The agent may make assumptions, jump into implementation, overbuild, lose the original goal in a long session, or move on without evidence. Generic prompts help temporarily but are not persistent project state. Full SDD frameworks can feel heavy for beginners.

## 4. Product positioning

**AgentGuardrail is the lightweight navigation and guardrail layer for AI-assisted building.**

It complements—not replaces—Git, tests, issue trackers, Spec Kit, OpenSpec, or the user's coding agent.

### Differentiation
- Beginner-first guided project discovery with plain-language explanations.
- Always-visible north star, non-goals, current milestone and one next action.
- Deliberate scope-change workflow instead of silently accepting every new idea.
- Small tasks with acceptance checks and evidence.
- Human-readable repo-local state that survives model/context changes.
- One core exposed through MCP and portable Skills; native host adapters are optional enhancements.

## 5. Core user journey

1. **Initialize** — `agent-guard init` creates a project workspace.
2. **Discover** — agent asks concise questions about desired outcome, user, problem, platform, constraints and success.
3. **Define** — produce a short project brief, MVP boundary, explicit non-goals and acceptance outcomes.
4. **Map** — summarize the existing codebase (or confirm it is greenfield), identify likely architecture areas and unknowns.
5. **Plan** — create milestones and small work items. Each item has purpose, allowed scope, acceptance criteria and verification method.
6. **Build** — agent retrieves current context and next action before substantial changes.
7. **Check direction** — new requests are classified as aligned, clarification-needed, or scope-change-proposed. The tool stores the decision; the agent explains it in plain language.
8. **Verify** — tests/checks or human verification are recorded as evidence.
9. **Handoff** — session summary records what changed, decisions, blockers and the next action.
10. **Ship** — final readiness checklist; deployment/publishing always requires explicit user approval.

## 6. MVP features

### P0 — must ship
- Local project initialization.
- Project brief and scope/non-goals.
- Milestone and task CRUD.
- Single active task per project (configurable later).
- Project compass, next action, and task context retrieval (`guardrail_read` / `guardrail://` resources).
- Decision log.
- Scope-change proposal and approval/rejection record.
- Verification evidence and task completion gate.
- Session handoff.
- CLI and MCP stdio server.
- Three or more portable Agent Skills.
- Installation/configuration guides for five requested platforms.

### P1 — after MVP validation
- Codebase inventory and project map (read-only).
- Git status/diff summary via safe, read-only subprocess calls.
- Test command presets with explicit allowlist and user confirmation.
- Optional project dashboard or local TUI.
- Additional native hooks and platform plugin packages.

### Explicitly out of scope for MVP
- Autonomous coding agent or model orchestration.
- Cloud accounts, team collaboration, hosted sync.
- Automatic background monitoring or telemetry.
- Arbitrary shell execution via MCP.
- Automatic commits, pushes, deployments or package publishing.
- Full issue tracker replacement.
- AI-generated architecture diagrams as a requirement.
- SQLite/Drizzle/Prisma as canonical storage; JSON/Markdown files remain canonical.

## 7. Functional requirements

### FR-01 Project brief
Store project name, one-sentence outcome, target user, problem, core user journey, platform, constraints, success criteria, assumptions and open questions.

### FR-02 Scope boundary
Store MVP scope, non-goals, deferred ideas and accepted scope-change records. New ideas must not silently modify approved scope.

### FR-03 Milestones and tasks
A task must have: title, objective, why it matters, status, milestone, dependencies, allowed paths (optional), acceptance criteria, verification plan, risk level and timestamps.

### FR-04 Next action
Return one recommended actionable step, plus why it is next and the source milestone/task. Avoid dumping the whole backlog by default.

### FR-05 Direction check
The tool provides the approved brief, scope and task context. The agent evaluates a proposed request and records one of: `aligned`, `needs_clarification`, `scope_change`. A scope change requires human approval.

### FR-06 Decision log
Record decision, context, alternatives, rationale, consequences, author and timestamp. Never silently rewrite historical decisions; supersede them with a new record.

### FR-07 Verification gate
A task cannot become `done` unless every required acceptance criterion is marked satisfied and at least one verification record exists. Verification may be automated test/check evidence or explicitly labeled human verification. A test not run must not be represented as passed.

### FR-08 Handoff
Create a concise session record containing completed work, current task, files touched (if known), tests/checks, decisions, blockers and next action.

### FR-09 Human-readable state
Project state must be readable and reviewable without a database or web service.

## 8. Non-functional requirements
- Node.js 22.14+ and TypeScript 6+.
- Linux, macOS and Windows support.
- Local-first; no network use in default local mode.
- Deterministic storage operations and Zod validation.
- Atomic file writes and corruption-safe behavior.
- Clear error messages suitable for non-expert users.
- MCP tool descriptions must be specific and concise.
- Unit and integration tests for every state transition.
- Project state changes must be Git-diff-friendly.

## 9. Success metrics for MVP
- A new user can initialize a project and create an approved brief without reading developer documentation.
- Agent can retrieve the current north star and one next action from all five target platforms.
- Agent cannot mark a task done without required evidence.
- Scope change is visible and requires explicit approval.
- A new session/agent can resume from stored state without relying on prior chat history.
- No network calls or telemetry occur by default.

## 10. UX principles
- Ask one question at a time; avoid giant questionnaires.
- Explain technical concepts in plain language.
- Prefer short summaries and one next action.
- Show assumptions explicitly.
- Offer `defer` for decisions that do not block the next step.
- Do not make the workflow bureaucratic: tiny tasks can use a lightweight template.

## 11. Competitive context and differentiation

The category already includes spec-driven development and agent harness tools, including GitHub Spec Kit, SpecDrive, Vibe Engineering and other MCP/skill workflows. AgentGuardrail must not compete by adding a larger phase pipeline or duplicating a kanban board. Its MVP should stay intentionally lightweight and center the beginner-friendly “north star + scope boundary + one next action + explicit change approval + evidence” loop.

Reference projects for product research (not dependencies):
- GitHub Spec Kit: https://github.github.com/spec-kit/
- SpecDrive: https://github.com/Connected-Mate/specdrive
- Vibe Engineering: https://github.com/ZEST-im/vibe-engineering
- Vibe Coding Library: https://github.com/arty-kk/vibe-coding

## 12. Rust Policy Engine addendum

**Status:** Approved architecture extension; implementation not started.

The Rust Engine is an internal subsystem of AgentGuardrail, not a separate replacement product.

### Goals
- Deterministic evaluation of normalized structured policy requests.
- Stable decision outcomes and reason codes.
- Cross-language compatibility through a versioned contract.
- NAPI-RS integration used by the existing TypeScript Core.

### Explicit boundaries
- TypeScript Core remains responsible for project state, JSON/Markdown storage, approval workflow, audit persistence, CLI and MCP orchestration.
- Rust does not own a parallel store, perform network I/O, execute shell commands, or intercept arbitrary host actions.
- Semantic interpretation of natural-language requests remains outside the deterministic evaluator.
- A passing policy decision is not proof of execution or universal enforcement.
- Existing human approval remains the only workflow that can authorize a protected scope transition; the current boolean attestation is not cryptographic proof of human identity.

See [Rust Engine PRD](rust-engine-prd.md), [CLI UX](rust-engine-ux-cli.md), and [Technical Architecture](rust-engine-architecture.md).

