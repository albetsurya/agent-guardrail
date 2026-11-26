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
