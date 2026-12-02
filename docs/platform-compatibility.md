# Platform Compatibility

AgentGuardrail targets these AI coding environments:

| Host | Universal MCP | Skills | Native packaging/hooks | Local verification status (2026-11-26, Linux) |
|---|---|---|---|---|
| Google Antigravity | Yes, stdio | Supported | `.antigravity-plugin/plugin.json`, `mcp_config.json`, `rules/agent-guardrail.md`, `skills/` | **Manifest validated**: `agy plugin validate adapters/antigravity --strict --json` (`agy 1.5.18`) passed with 0 errors and 0 warnings. Live IDE session unverified. |
| OpenCode | Yes, stdio | Supported through `.opencode/skills` | `opencode.json` (`mcp.servers`) + `.opencode/skills/` | **Config schema verified**: `opencode mcp add` (`opencode v2.2.5`) confirmed the `mcp.servers` schema; canonical skills synced & tested via `scripts/skills.mjs`. Live agent session unverified. |
| Claude Code | Yes, stdio | Supported | `.claude-plugin/plugin.json`, `.mcp.json`, `skills/` | **Template & skill sync verified**: JSON manifests valid and canonical skills synced; `claude` CLI is not installed on this machine (live host unverified). |
| OpenAI Codex | Yes, stdio | Supported | `.codex-plugin/plugin.json`, `skills/`, `examples/platforms/codex-config.toml` | **Template & skill sync verified**: JSON manifest and TOML template valid, canonical skills synced; `codex` CLI is not installed on this machine (live host unverified). |
| Cursor | Yes, stdio | Supported | `plugin.json`, `mcp.json`, `skills/` | **Template & skill sync verified**: JSON manifests valid and canonical skills synced; `cursor` CLI is not installed on this machine (live host unverified). |

## Compatibility principles

1. The same MCP server and canonical Skills (`skills/`) provide the shared capabilities.
2. Adapter copies under `adapters/` are generated/verified via `pnpm skills:sync` and `pnpm skills:check`.
3. Host-native packaging is distribution glue, not a second implementation of AgentGuardrail logic.
4. MCP connectivity does not mean every host action can be blocked or intercepted; enforcement of edits/terminal actions depends on each host's native permissions and hooks.

## Official documentation

- Claude Code: https://code.claude.com/docs/en/plugins
- Codex plugins: https://developers.openai.com/api/docs/guides/agents-api/tools/plugins
- Cursor plugins: https://cursor.com/docs/plugins
- Antigravity plugins: https://antigravity.google/docs/plugins
- OpenCode MCP: https://opencode.ai/docs/mcp-servers
- OpenCode skills: https://opencode.ai/docs/skills
- MCP TypeScript SDK v2: https://ts.sdk.modelcontextprotocol.io/v2/

Do not state that a platform integration is fully runtime-verified until it has been tested inside a live session of that host.


## Rust native addon compatibility

The Rust/NAPI addon is currently validated in the repository CI on Ubuntu and Windows. The separate macOS workflow is configured but has no successful run verified for the current release candidate. These build checks are distinct from live compatibility testing inside each AI host. The Core tarball can include the native binary built for the packaging host, but this artifact is not portable across OS/architectures. A supported cross-platform public install selector remains pending; see [Rust Engine Technical Architecture](rust-engine-architecture.md).

 
## Rust native package support matrix

| Runtime target | Native package | Status in Step 7 |
|---|---|---|
| Linux x64 GNU/glibc | `@agent-guardrail/native-linux-x64-gnu` | Built and smoke-tested by Ubuntu CI |
| macOS x64 | `@agent-guardrail/native-darwin-x64` | Built and smoke-tested by Intel macOS CI |
| macOS arm64 | `@agent-guardrail/native-darwin-arm64` | Built and smoke-tested by Apple Silicon macOS CI |
| Windows x64 MSVC | `@agent-guardrail/native-win32-x64-msvc` | Built and smoke-tested by Windows CI |

The public selector package `@agent-guardrail/native` uses optional dependencies and selects the matching binary at runtime. Linux musl, Linux ARM64, Windows ARM64, and other targets are explicitly unsupported. A missing optional dependency fails closed; there is no TypeScript policy fallback. CI success is required before treating a target as validated.
