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

## ADR-0008 — Rust as a pure policy-evaluation subsystem

**Status:** Accepted; M1 domain foundation CI-verified; M2 pure evaluator implemented, CI verification pending

Add a Rust workspace as an adjunct to the existing TypeScript product. Rust owns deterministic evaluation of versioned, normalized policy requests only. The existing TypeScript Core remains the application orchestrator and owner of project state, filesystem persistence, approval workflow, audit persistence, and compatibility contracts. Rust does not infer natural-language intent, execute actions, or provide a universal sandbox. See [Rust Engine PRD](rust-engine-prd.md) and [Technical Architecture](rust-engine-architecture.md).

## ADR-0009 — Hybrid Rust and Node integration through NAPI-RS

**Status:** Accepted; implementation not started

Expose the pure Rust evaluator to Node.js through a small NAPI-RS binding and a dedicated `@agent-guardrail/native` workspace package. The existing CLI and MCP server continue to call the same TypeScript Core adapter. Native package availability must be explicit; do not silently report Rust evaluation when the native module is unavailable. Supported platform artifacts must be built and tested before publication.

## ADR-0010 — Existing CLI remains the only CLI experience

**Status:** Accepted; implementation not started

Keep `agent-guard` as the sole user-facing CLI. Add a policy-oriented command group only after checking for command conflicts. Do not introduce a parallel Rust CLI or web dashboard in the MVP. The existing `agent-guard audit` command remains reserved for the Anti-Slop static scanner. See [CLI UX Specification](rust-engine-ux-cli.md).

## ADR-0011 — Rust workspace inside the existing monorepo

**Status:** Accepted; M1 workspace scaffold implemented and CI-verified (17 Rust unit tests)

Keep `packages/core`, `packages/cli`, and `packages/mcp-server` intact. Add a Cargo workspace under `rust/` and a Node package under `packages/native/`. The pnpm workspace remains responsible for JavaScript packages; Cargo manages Rust crates independently. The canonical project state remains JSON/Markdown under `.agentguardrail/`.


## ADR-0012 — Approval attestation trust boundary

**Status:** Proposed; implementation not authorized

Keep approval authenticity, expiry, revocation, replay prevention, and atomic consumption in a trusted, stateful TypeScript Core boundary. Caller-supplied booleans and self-asserted source fields are never proof of human approval. The Rust evaluator remains pure and accepts only consistency context today; any future validated claims must be constructed by the trusted boundary. See [Approval Attestation Trust Boundary](adr-0012-approval-attestation-trust-boundary.md).
