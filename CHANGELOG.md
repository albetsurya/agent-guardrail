# Changelog

All notable changes to AgentGuardrail will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.6] - 2026-12-03

### Fixed
- Build release recovery bundles from the commit selected by the release tag.
- Validate the recovery tag and workspace version before selecting the release source. Read the manual input as an environment value.

## [0.1.5] - 2026-12-03

### Fixed
- Prepared a clean patch release across all eight npm packages after the immutable v0.1.4 Windows native package integrity conflict. Existing v0.1.4 packages remain unchanged.
- npm release preflight now reports every package integrity conflict before publishing any package.

## [0.1.4]

### Added
- Added an npm platform selector with optional native packages for Linux x64 GNU/glibc, macOS x64/arm64, and Windows x64 MSVC. Core now resolves the Rust evaluator through this selector; unsupported targets fail closed.
- Added native build and package verification for the matching platform artifact in CI.
- Integrated the Rust policy evaluator through NAPI-RS into Core scope-proposal creation and approved scope-change application; Core retains human approval, locking, audit, and persistence.

### Security
- Hardened Core-owned approval boundaries and MCP idempotency request binding. Idempotency retention is bounded; it is not a permanent one-time nonce ledger.

### Notes
- Keep optional dependencies enabled when installing CLI or MCP. Scope governance requires a matching native package on Linux x64 GNU/glibc, macOS Intel, macOS Apple Silicon, or Windows x64 MSVC.

## [0.1.3] - 2026-12-01

### Fixed
- The MCP server now reports its version from `packages/mcp-server/package.json` during the MCP initialize handshake, keeping host-visible metadata aligned with the published package.

## [0.1.2] - 2026-12-01

### Fixed
- `agent-guard --version` now reads the CLI package version from `package.json`, preventing the displayed version from drifting from the published package.

## [0.1.1] - 2026-12-01

### Changed
- **Filesystem lock recovery and corruption handling**:
  - Existing `.write.lock` files are no longer reclaimed automatically based on lock age or PID liveness. A timed-out writer must inspect the lock owner and perform manual recovery only after verifying that the owner is no longer active.
  - `StorageOptions.lockStaleMs` remains accepted for source compatibility but is deprecated and has no effect. Applications that relied on automatic stale-lock recovery must update their operational recovery procedure.
  - Corrupt JSON and structurally invalid idempotency state are preserved; AgentGuardrail attempts a backup and reports when backup creation fails rather than silently continuing.
  - New state directories and files request owner-only POSIX permissions where supported. Atomic rename does not promise crash durability, and path-based checks do not eliminate all same-user TOCTOU races.

### Added
- **Deterministic Anti-Slop Audit, Strict Hooks & `--with-hooks` Setup**:
  - Added `AuditService` (`agent-guard audit`, `guardrail_read target="audit"`) to scan code comments and docs offline for decorative banners, comment emoji, redundant end markers, vague TODOs, AI buzzwords, and unfinished placeholder text.
  - Upgraded `hooks/guardrail-hook.mjs` with `--host antigravity|claude-code` and `--strict` / `AGENT_GUARDRAIL_HOOK_STRICT=1` enforcement for active task `allowed_paths`, added `adapters/claude-code/hooks/`, and added `--with-hooks` / `--strict-hooks` to `agent-guard setup`.
- **Read-Only Inventory, MCP Instructions, Lifecycle Hooks & Global Setup**:
  - Added read-only `InventoryService` (`agent-guard inventory` and `guardrail_read target="inventory"`) to inspect manifests, stacks, directories, and entry points on brownfield repositories.
  - Added MCP `instructions` on `initialize` and the `anti-slop-review` prompt to `packages/mcp-server`.
  - Added `--global` (`-g`) and `--update` support to `agent-guard setup`, `skills install`, and `skills remove`.
  - Added optional `anti-slop-ui` and `anti-slop-human` skills (MIT adapted from `miqdadbadjuber/anti-slop`), plugin SVG logo (`assets/logo.svg`), and non-blocking lifecycle hooks (`hooks.json` + `hooks/guardrail-hook.mjs`) for Antigravity.
- **One-Command Setup, Safe MCP Merge & Root Antigravity Plugin**:
  - Added `agent-guard setup` with host directory auto-detection, interactive prompts (or `--yes`), opt-in Anti-Slop selection, and non-destructive MCP config merging (`.mcp.json`, `.cursor/mcp.json`, `mcp_config.json`, `opencode.json`, `.codex/config.toml`) with automatic backup.
  - Added `agent-guard skills remove` and updated skill installation to replace/remove only AgentGuardrail-managed skills while preserving unrelated third-party skills.
  - Added root `.antigravity-plugin/plugin.json`, `mcp_config.json`, and `rules/agent-guardrail.md` so Antigravity can install directly from the repository URL.
- **CLI Skill Installer & MCP Config Generator**:
  - Bundled canonical skills inside `@agent-guardrail/cli` and added `agent-guard skills list`, `agent-guard skills install`, and `agent-guard mcp-config` for zero-clone setup.
  - Added marketplace manifests at `.agents/plugins/marketplace.json`, `.claude-plugin/marketplace.json`, and `.cursor-plugin/marketplace.json`.
- **Optional Anti-Slop Quality Skills (ADR-0007)**:
  - Added opt-in `anti-slop-code` and `anti-slop-copywriting` canonical skills adapted under MIT license from `miqdadbadjuber/anti-slop` (see [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)).
  - Updated `scripts/skills.mjs` with `list`, `--with-antislop`, `--include-optional`, `--skills`, and cross-host skill directory overlap warnings while keeping default installs limited to the 4 core workflow skills.
- **Open-Source Community Governance**:
  - Added [CONTRIBUTING.md](./CONTRIBUTING.md), [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md), and GitHub issue/PR templates under `.github/`.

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
