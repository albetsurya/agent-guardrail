<div align="center">

![AgentGuardrail Banner](assets/hero-banner.png)

# AgentGuardrail

**Universal AI Coding Guardrails — Keep your AI build on course.**

[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.14-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MCP SDK v2](https://img.shields.io/badge/MCP_SDK-v2.4-6E56CF?style=flat-square)](https://ts.sdk.modelcontextprotocol.io/v2/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)

[Quick Start](#-quick-start) · [Screenshots](#-screenshots) · [Capabilities](#-five-core-capabilities) · [Integrations](#-platform-integrations) · [Architecture](#-architecture--security)

</div>

---

## Why AgentGuardrail?

AI coding assistants write code rapidly, but conversational *vibe coding* introduces four recurring engineering failures:

1. **Scope Drift** — Agents eagerly add unapproved features (payment gateways, extra frameworks, refactors) mid-sprint without surfacing cost or timeline impact.
2. **Session Amnesia** — Switching between Cursor, Claude Code, or Codex forces you to re-explain the product goal, stack decisions, and current blockers.
3. **Unverified "Done" Claims** — Models frequently report tasks finished without running tests or linking verifiable evidence.
4. **Unclear Next Steps** — Backlogs balloon into speculative lists instead of focusing on one deliverable slice at a time.

**AgentGuardrail** solves this by placing a deterministic, local-first guardrail layer between you and your coding agents. It exposes **26 MCP tools**, **4 resources**, **3 workflow prompts**, a **terminal CLI (`agent-guard`)**, and **portable Agent Skills** backed by human-readable JSON state inside `.agentguardrail/`.

> AgentGuardrail is a **project workflow guardrail**, not an autonomous coding agent or a universal execution security sandbox. MCP governs structured project state and verification evidence; preventing arbitrary host file writes or shell commands outside AgentGuardrail requires each coding host's native hooks and permissions.

---

## 🎯 Five Core Capabilities

| Capability | Purpose | Guardrail Enforcement |
| :--- | :--- | :--- |
| **1. Project Compass** | Captures product outcome, target users, constraints, and approved non-goals. | Rejects silent brief mutations until explicitly approved by a human. |
| **2. Scope Guard** | Evaluates new feature requests against the agreed MVP boundary. | Blocks direct scope expansion; forces a qualitative impact proposal (`SCOPE-*`) requiring explicit approval. |
| **3. Next Action Engine** | Calculates the highest-priority ready task inside the active milestone. | Respects task dependencies (with cycle detection) and prevents multi-task sprawl. |
| **4. Verification Gate** | Enforces acceptance criteria and distinguishes verification provenance (`host_observed` with exit code, `human_confirmed`, or `agent_reported`). | Completion tools reject missing proof (`VERIFICATION_REQUIRED`), validate exit codes, and support `--require-trusted` / `require_trusted`. |
| **5. Context Handoff** | Serializes decisions, modified files, blockers, and next actions. | Allows Claude Code, Codex, Cursor, Antigravity, and OpenCode to resume seamlessly with zero transcript dependency. |

---

## 📸 Screenshots

### Discovery, Scope Guard & Project Status
Catching unapproved scope creep mid-sprint and preserving explicit MVP boundaries from the terminal:

![CLI Scope Guard and Status](assets/screenshot-cli-scope.png)

### Verification Gate & Cross-Agent Handoff
Blocking premature task completion until concrete test proof is recorded, then generating a resumable handoff snapshot:

![Verification Gate and Cross-Agent Handoff](assets/screenshot-verification-gate.png)

---

## 🚀 Quick Start

### Prerequisites
- **Node.js** `22.14+`
- **pnpm** `10+`

### Installation & Build

```bash
git clone https://github.com/albetsurya/agent-guardrail.git
cd agent-guardrail

corepack enable
pnpm install --frozen-lockfile
pnpm check
pnpm build
```

### Initialize in a Target Project

```bash
# Run interactive beginner-friendly discovery
node /ABSOLUTE/PATH/TO/agent-guardrail/packages/cli/dist/index.js init --interactive

# Check repository state & integrity
node /ABSOLUTE/PATH/TO/agent-guardrail/packages/cli/dist/index.js status
node /ABSOLUTE/PATH/TO/agent-guardrail/packages/cli/dist/index.js doctor
```

If linked globally (`pnpm link --global` in `packages/cli`), you can use `agent-guard` or `aguard` directly anywhere.

---

## 🔌 Platform Integrations

AgentGuardrail ships a single shared MCP server (`@agent-guardrail/mcp-server`) over `stdio` alongside canonical Agent Skills (`skills/`) synchronized across five ecosystems:

| AI Host | MCP Transport | Native Packaging & Skills | Config Template |
| :--- | :--- | :--- | :--- |
| **Claude Code** | `stdio` | `.claude-plugin/plugin.json`, `.mcp.json`, `skills/` | [claude-code.mcp.json](examples/platforms/claude-code.mcp.json) |
| **OpenAI Codex** | `stdio` | `.codex-plugin/plugin.json`, `skills/` | [codex-config.toml](examples/platforms/codex-config.toml) |
| **Cursor** | `stdio` | `plugin.json`, `mcp.json`, `skills/` | [cursor.mcp.json](examples/platforms/cursor.mcp.json) |
| **Google Antigravity** | `stdio` | `.antigravity-plugin/plugin.json`, `mcp_config.json`, `rules/agent-guardrail.md`, `skills/` | [antigravity.mcp_config.json](examples/platforms/antigravity.mcp_config.json) |
| **OpenCode** | `stdio` | `opencode.json` (`mcp.servers`), `.opencode/skills/` | [opencode.json](examples/platforms/opencode.json) |

To install canonical skills into a target repository with automatic backup and dry-run preview:

```bash
node scripts/skills.mjs install --target opencode --dest /PATH/TO/TARGET/PROJECT --dry-run
node scripts/skills.mjs install --target claude-code --dest /PATH/TO/TARGET/PROJECT
```

---

## 🛡 Architecture & Security

```text
  [ Claude Code ]   [ Codex ]   [ Cursor ]   [ Antigravity ]   [ OpenCode ]
         │              │            │               │               │
         └──────────────┴────────────┴───────┬───────┴───────────────┘
                                             │ stdio JSON-RPC (MCP SDK v2)
                                             ▼
    ┌────────────────────────────────────────────────────────────────────┐
    │  @agent-guardrail/mcp-server  &  @agent-guardrail/cli              │
    └────────────────────────────────┬───────────────────────────────────┘
                                     ▼
    ┌────────────────────────────────────────────────────────────────────┐
    │  @agent-guardrail/core (Deterministic Domain & Guardrail Engine)   │
    │  • Zod v4 strict validation & state machines                       │
    │  • Atomic temp-file writes + exclusive .write.lock (stale PID safe)│
    │  • Optimistic revision control (REVISION_CONFLICT)                 │
    │  • Symlink-escape prevention (root, directory, leaf file checks)   │
    │  • Corrupt JSON quarantine snapshots (.backups/)                   │
    └────────────────────────────────┬───────────────────────────────────┘
                                     ▼
                          .agentguardrail/ (Local JSON/MD)
```

### Core Guarantees
- **Zero Cloud & Zero Telemetry**: 100% local-first execution; `src/` contains zero network clients or arbitrary shell execution (`child_process` banned in core/server source via AST security tests).
- **Backward Compatibility**: Automatically detects existing `.buildcompass/` state directories while defaulting new projects to `.agentguardrail/`.
- **Clean Packaging**: Workspace tarballs exclude test suites, `.tsbuildinfo`, `.env`, and runtime state.

---

## 📚 Documentation

- [Product Requirements](docs/product-requirements.md) — Goals, non-goals, and user workflows
- [Architecture](docs/architecture.md) — Monorepo layout and modular core design
- [CLI Specification](docs/cli.md) — Complete `agent-guard` command surface and exit codes
- [MCP Tool Contract](docs/mcp-tools.md) — Schemas for all 26 tools, 4 resources, and 3 prompts
- [Platform Compatibility](docs/platform-compatibility.md) — Host capabilities and validation status
- [Platform Install Guide](docs/platform-install.md) — Step-by-step setup per IDE/agent
- [Security Model](docs/security.md) — Threat model, symlink jails, and secret hygiene
- [Testing & Release](docs/testing-and-release.md) — Quality gates and automated test suite

---

## 📄 License

Distributed under the **MIT License**. See [LICENSE](LICENSE) for full details.
