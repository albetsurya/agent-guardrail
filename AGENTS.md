# Repository instructions for coding agents

## Mission
AgentGuardrail keeps AI-assisted software projects aligned with a human-approved goal. It is a guide and a lightweight guardrail, not an autonomous product owner.

## Non-negotiable rules
1. Read `docs/product-requirements.md`, `docs/architecture.md`, `docs/security.md`, and `docs/decisions.md` before implementation.
2. Node.js 22.14+ and TypeScript are the primary runtime and language. Use pnpm workspaces.
3. Implement the domain core before the MCP adapter or platform-specific integration.
4. Keep project state human-readable, Git-friendly, and stored inside `.agentguardrail/`.
5. Do not silently invent product requirements, credentials, integrations, dates, or user preferences.
6. Ask one concise question at a time during project discovery. Offer sensible defaults and allow the user to defer optional decisions.
7. Never silently expand the agreed MVP. Record a proposed scope change and ask for approval.
8. Never claim a task is verified without recording the command/check and its result or a clearly labeled human verification.
9. Never run destructive shell commands, deployments, data migrations, package publishing, or remote writes without explicit user approval.
10. MCP tools must validate inputs and return structured, actionable results. Keep reasoning in the agent; keep state mutation and validation deterministic in the tool.
11. Do not claim MCP can intercept all agent actions. Cross-platform enforcement is best-effort and depends on each host's native hooks.
12. Write code, identifiers, docstrings, and technical documentation in English. User-facing examples may be Indonesian or English.
13. No hidden telemetry, background monitoring, or network calls by default.
14. The canonical MVP store is JSON/Markdown under `.agentguardrail/`. Do not add SQLite, Drizzle or another database without an approved ADR; any future index must be rebuildable from canonical files.
15. Use the official MCP TypeScript SDK v2 (`@modelcontextprotocol/server`) and verify current APIs before changing server transport or lifecycle code.
16. The approved Rust workspace is a pure deterministic policy evaluator only. Keep project state, filesystem storage, human approval workflow, CLI/MCP orchestration, and audit persistence in the existing TypeScript Core. Do not add Rust filesystem/network I/O or claim universal execution enforcement.

## Engineering workflow
- Inspect the existing repository before changing files.
- Add or update ADRs for material architectural changes.
- Add tests with every feature and regression fix.
- Run formatting, lint, type checks, unit tests, integration tests and package smoke tests before reporting completion.
- Keep changes small and reviewable. Do not scaffold future phases unless requested by the current phase.

## Definition of done
A change is done only when its acceptance criteria are met, relevant tests pass, verification evidence is recorded, documentation is updated, and the final report clearly lists limitations and unverified items.


## Rust Anything skill

When working on the approved Rust evaluator, read `.agents/skills/rust-anything/AGENTGUARDRAIL.md` before consulting the vendored Rust Anything skill. The project-specific boundary is authoritative and narrows the upstream workflow. Use only the TypeScript/NAPI-RS interoperability guidance that fits the approved architecture; never initiate whole-app migration or rewrite TypeScript ownership boundaries.
