# Security Policy

AgentGuardrail keeps AI coding workflow state local, human-readable, and under explicit user control.

## Positioning & Boundaries

- **Project workflow guardrail, not an execution sandbox**: AgentGuardrail governs structured project state (`.agentguardrail/`). MCP tools do not intercept arbitrary file modifications, git writes, or shell commands executed directly by host coding agents outside AgentGuardrail.
- **Hard enforcement**: Blocking unsafe file edits or terminal actions requires each host's native hooks, permissions, or OS/container isolation.

## Privacy & Local-First Guarantees

- **No cloud accounts or remote sync**: All project state lives locally inside `.agentguardrail/` as JSON and Markdown.
- **No telemetry**: AgentGuardrail sends zero analytics, usage pings, or crash reports.
- **No network or arbitrary shell calls**: Core, CLI, and MCP server `src/` packages contain zero HTTP clients or shell-spawning primitives (enforced by automated tests).

## Filesystem & State Integrity

- Project root resolves only from trusted process configuration (`AGENT_GUARDRAIL_ROOT`) or `process.cwd()`. Tool arguments cannot escape `projectRoot`.
- Traversal IDs (`..`), symlinked state roots, symlinked collection directories, and symlinked leaf files are rejected.
- Writes are atomic (temp file + `0o600` permissions + rename) under a stale-PID-safe `.write.lock`.
- Corrupt JSON is never silently overwritten; quarantined copies are saved under `.agentguardrail/.backups/`.

## MCP Server Safety

- Runs strictly over local `stdio` transport; stdout emits JSON-RPC frames only, and logs go to `stderr`.
- Exposes 6 scoped workflow tools (`guardrail_read`, `guardrail_project`, `guardrail_plan`, `guardrail_scope_guard`, `guardrail_verify`, `guardrail_handoff`) with strict Zod v4 validation and structured `isError` responses.
- Verification records explicitly distinguish provenance (`agent_reported`, `host_observed` with integer `exit_code`, and `human_confirmed`).

## Reporting a Vulnerability

Please report security vulnerabilities privately via **GitHub Security Advisories** on [albetsurya/agent-guardrail](https://github.com/albetsurya/agent-guardrail/security/advisories) rather than opening a public GitHub issue.
