# Platform Installation Notes

AgentGuardrail is primarily a local MCP server plus portable Agent Skills. The examples under `examples/platforms/` are templates. Replace absolute paths with the real AgentGuardrail checkout and target project paths. Build the workspace before pointing a host at `packages/mcp-server/dist/index.js`.

## Build locally

```bash
pnpm install
pnpm build
```

Set `AGENT_GUARDRAIL_ROOT` to the user's project repository. This is trusted process configuration, not a value the agent may change per tool call.

## Claude Code

Use a project `.mcp.json` or the current `claude mcp add` workflow with a stdio command and args. The plugin skeleton is in `adapters/claude-code/`; canonical Skills are copied into its `skills/` directory. Confirm current manifest and hook schemas before publishing.

## Codex

Add the local stdio MCP server with `codex mcp add` or `[mcp_servers.<name>]` in `~/.codex/config.toml` / a trusted project `.codex/config.toml`; see `examples/platforms/codex-config.toml`. The example plugin skeleton in `adapters/codex/` packages Skills only. Keep local process configuration separate unless current Codex plugin docs explicitly support the needed stdio config shape.

## Cursor

Cursor accepts MCP servers and Skills. It supports Agent Plugins (root `plugin.json`, portable Skills and MCP configuration) as well as its Cursor-specific format (`.cursor-plugin/plugin.json`) that can add rules, agents, commands and hooks. The example uses the portable Agent Plugin route. Follow Cursor's current notes about plugin-root variable expansion.

## Google Antigravity

A native plugin uses `plugin.json` (or `.antigravity-plugin/plugin.json`) and may include `mcp_config.json`, Skills, rules, agents and hooks. Run `agy plugin validate` when available before sharing. For multi-provider packaging, keep each provider's manifest in the correct provider-specific directory.

## OpenCode

Configure the local server under `mcp.servers` in `opencode.json`/`opencode.jsonc`, using `type: "local"`, `command: ["node", ".../dist/index.js"]`, `cwd: "."`, and `environment.AGENT_GUARDRAIL_ROOT: "."`. Install Skills under `.opencode/skills/<skill-id>/SKILL.md`. The current example is `adapters/opencode/opencode.json`.

## Important limitations

- MCP gives agents access to AgentGuardrail state and controlled operations; it does not intercept every file edit or terminal action performed by every host.
- Native hooks differ by host and must be verified separately.
- Example configuration syntax can change; official platform docs are authoritative.
