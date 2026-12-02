# Architecture Decisions

## ADR-0001 — TypeScript monorepo

**Status:** Accepted

Use Node.js 22.14+ and TypeScript 6+ with pnpm workspaces. The domain core, CLI and MCP adapter share types and validation. Do not add a second Python runtime in MVP.

## ADR-0002 — Filesystem is canonical storage

**Status:** Accepted

Use JSON for structured state and Markdown for prose under `.agentguardrail/` (with canonical JSON template in `templates/task.json`). This is human-readable and Git-friendly. Do not add SQLite/Drizzle in MVP. A future index must be fully rebuildable from the canonical files.

## ADR-0003 — MCP v2 SDK

**Status:** Accepted and verified (`@modelcontextprotocol/server@2.4.0`)

Use the official MCP TypeScript SDK v2 (`@modelcontextprotocol/server@2.4.0`) with `McpServer`, `registerTool`, Zod v4 (`zod@4.6.7`) `inputSchema` schemas, and `serveStdio` from `@modelcontextprotocol/server/stdio` for local agent integrations. Diagnostics are written exclusively to `stderr` so `stdout` carries only JSON-RPC frames.

## ADR-0004 — Core is host-independent

**Status:** Accepted

CLI and MCP server call the same domain services. Claude Code, Codex, Cursor, Antigravity and OpenCode adapters may package Skills/configuration/hooks but must not contain product business logic.

## ADR-0005 — No autonomous approval

**Status:** Accepted

The AI agent can draft a brief or scope-change proposal but cannot approve it. Only a separately confirmed user decision may change approved scope.

## ADR-0006 — Consolidated 6-tool MCP surface and clean v0.1.0 naming

**Status:** Accepted

Before the `v0.1.0` public release, the MCP adapter surface was consolidated from 26 granular tools down to **6 cohesive action-grouped tools** (`guardrail_read`, `guardrail_project`, `guardrail_plan`, `guardrail_scope_guard`, `guardrail_verify`, `guardrail_handoff`) with `guardrail://` resource URIs. This drastically reduces LLM context-window token usage when AgentGuardrail runs alongside other MCP servers. Pre-release legacy naming (`CompassError`, `.buildcompass/`, `BUILD_COMPASS_*`, `build-compass-mcp`, `compass` bin) was removed to avoid pre-1.0 technical debt.

## ADR-0007 — Optional Anti-Slop quality skills (opt-in)

**Status:** Accepted

Adopt optional quality-filter skills (`anti-slop-code` and `anti-slop-copywriting`, adapted under MIT license from `miqdadbadjuber/anti-slop`) as opt-in canonical Agent Skills without expanding the 6-tool MCP contract, `.agentguardrail/` schema, or Node.js-only runtime (no Python helper scripts). Default project skill installation installs only the 4 core workflow skills; users opt in via `--with-antislop`, `--include-optional`, or `--skills`.

## ADR-0008 — Rust-first backend and infrastructure direction

**Status:** Proposed

Adopt Rust as the primary implementation language for future security-sensitive backend and infrastructure components, including policy evaluation, gateway enforcement, identity/authorization primitives, controlled execution, and audit processing. Keep TypeScript for the dashboard and TypeScript SDK, and support Python as a consumer SDK if validated.

This decision does **not** authorize a wholesale rewrite. Preserve working TypeScript Core behavior and contracts while migrating bounded components behind explicit interfaces. NAPI-RS may bridge the existing TypeScript application and Rust components during migration; it is not a permanent requirement for all components. Prefer a modular Rust workspace and a small number of deployable processes over premature microservices.

The decision remains Proposed until the current M0–M5 integration is audited, migration boundaries and compatibility requirements are documented, and the Rust-first architecture is reviewed against product and operational needs.

## ADR-0009 — Evolution toward AI agent governance infrastructure

**Status:** Proposed

Evaluate expanding AgentGuardrail from its current AI-coding project workflow guardrails into vendor-neutral AI agent governance and security infrastructure. The proposed product scope includes agent identity, tool access authorization, gateway enforcement, risk-aware human approval, controlled execution, audit/observability, and hybrid deployment.

This is a product-direction proposal, not a claim that the current product already provides these capabilities. Do not replace the existing Product Requirements or public positioning until competitive research, threat modeling, protocol feasibility, target-customer validation, and an end-to-end protected workflow have been reviewed.

Any platform MVP must prove that governed tool execution passes through an enforceable gateway, that policy decisions are distinct from execution results, and that approval cannot be forged by a caller-supplied assertion.

## ADR-0010 — Security without friction

**Status:** Proposed

Treat usability and operational simplicity as product requirements alongside security. Prefer safe defaults, guided onboarding, risk-based rather than universal approvals, actionable errors, progressive disclosure, low operational burden, and measured latency. Do not add a security control that creates disproportionate friction without a documented threat reduction and validated user need.

Initial targets (not guarantees): first successful local integration under 10 minutes; local policy evaluation p95 <= 5 ms; gateway overhead p95 <= 20 ms and p99 <= 50 ms. Validate with reproducible benchmarks and usability tests before making public claims.
