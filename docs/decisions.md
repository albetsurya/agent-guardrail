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
