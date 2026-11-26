# Changelog

All notable changes to AgentGuardrail will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-11-26

### Added
- **Domain Core (`@agent-guardrail/core`)**:
  - Local-first JSON/Markdown store under `.agentguardrail/` with Zod v4 validation, optimistic revision checks, idempotency deduplication, atomic temp-file writes, and stale-PID-safe `.write.lock` serialization.
  - Project Compass, Scope Guard (with human-confirmed approval gates), Next Action Engine (DAG + dependency cycle detection), append-only Decision Log with supersession, and Session Handoffs.
  - Verification Gate with provenance tracking (`agent_reported`, `host_observed` requiring consistent `exit_code`, `human_confirmed`) and `--require-trusted` / `require_trusted` enforcement.
  - Filesystem boundary jail rejecting symlinked roots, directories, leaf files, and traversal IDs, plus non-destructive `.backups/` quarantine and `doctor()` diagnostics.
- **Terminal CLI (`@agent-guardrail/cli`, `agent-guard`)**:
  - Interactive discovery (`init --interactive`), scripted workflows (`brief`, `scope`, `milestone`, `task`, `decision`, `alignment`, `handoff`, `export`), `doctor`/`repair`, and deterministic exit codes `0/1/2/3/4`.
- **MCP Server (`@agent-guardrail/mcp-server`, `agent-guardrail-mcp`)**:
  - Built on official MCP TypeScript SDK v2 (`@modelcontextprotocol/server`) over `stdio`.
  - Token-efficient **6-tool contract** (`guardrail_read`, `guardrail_project`, `guardrail_plan`, `guardrail_scope_guard`, `guardrail_verify`, `guardrail_handoff`), **4 resources** (`guardrail://project/compass`, `guardrail://project/scope`, `guardrail://project/next-action`, `guardrail://tasks/{task_id}`), and **3 prompts** (`project-kickoff`, `stay-on-track`, `verify-and-handoff`).
- **Portable Skills & Multi-Host Adapters**:
  - Canonical Agent Skills (`project-kickoff`, `scope-change-review`, `stay-on-track`, `verify-and-handoff`) synchronized across Claude Code, OpenAI Codex, Cursor, Google Antigravity, and OpenCode with `npx` zero-clone MCP configs.
- **CI/CD & Governance**:
  - Cross-platform GitHub Actions CI (`ubuntu-latest`, `macos-latest`, `windows-latest`), release tarball + `SHA256SUMS.txt` workflow, [SECURITY.md](./SECURITY.md), and end-to-end walkthrough in [examples/workflows/empty-to-done.md](./examples/workflows/empty-to-done.md).
