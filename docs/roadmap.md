# Roadmap

## Phase 0 — Validate product and technical foundation
Deliverables:
- Confirm Node.js 22.14+ and pnpm 10 on the supported operating systems.
- Verify the official MCP TypeScript SDK v2 API, package exports and stdio lifecycle.
- Spike one tool call with MCP Inspector or an official client.
- Confirm Agent Skills and plugin packaging for the target platforms.
- Record exact dependency versions in `pnpm-lock.yaml` and add ADRs for MCP SDK and storage.

Exit criteria: reproducible `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test`, and one hello-world MCP tool call.

## Phase 1 — Domain core and local project state
Deliverables:
- Zod models, JSON/Markdown storage, atomic write utility and revision handling.
- Project init, brief, scope, tasks, proposals, evidence and handoffs.
- Task and scope state machines.
- Unit tests for corruption, path traversal, symlinks and state transitions.

Exit criteria: domain service tests pass without an MCP host.

## Phase 2 — Friendly CLI
Deliverables:
- `agent-guard init`, `doctor`, `status`, `task next`, `brief`, `scope`, `handoff`.
- Interactive beginner-friendly kickoff.
- JSON output mode.

Exit criteria: a new user can create a valid project compass and a next action without editing JSON manually.

## Phase 3 — MCP server and Skills
Deliverables:
- MCP read/write tools in `docs/mcp-tools.md`.
- Resources for current compass, scope and task context.
- Skills: kickoff, stay-on-track, verify-and-handoff, scope-change-review.
- MCP Inspector and automated protocol integration tests.

Exit criteria: all core use cases can be completed through an MCP host without manual filesystem editing.

## Phase 4 — Platform compatibility
Deliverables:
- Claude Code, Codex, Cursor, Antigravity and OpenCode setup examples.
- Skill installation script with dry-run and backup.
- Native manifests/hooks only where supported and verified.
- Compatibility matrix with tested versions and test date.

Exit criteria: smoke-tested setup on at least one supported version per platform, or clearly marked partial support.

## Phase 5 — Direction and verification intelligence
Deliverables:
- Alignment assessment workflow.
- Scope-change proposal and approval.
- Proof-gated completion.
- Context handoff and recovery flow.

Exit criteria: integration tests prove an out-of-scope request cannot silently change approved scope and tasks cannot be closed without verification.

## Phase 6 — Optional project map (P1)
Deliverables:
- Read-only file tree, dependency manifests, routes/entry points where safely detectable.
- Git status and diff summary.
- Unknowns and risk map.

Exit criteria: inventory is explicitly best-effort and never modifies project source.

## Phase 7 — Optional UI and ecosystem
Only after usage validation: TUI or local dashboard, plugin marketplace packaging, team sync and external issue trackers.
