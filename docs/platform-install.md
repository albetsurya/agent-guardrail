# Platform Installation Notes

AgentGuardrail is primarily a local MCP server (`@agent-guardrail/mcp-server`) plus portable Agent Skills (`skills/`). Templates under `examples/platforms/` use `npx -y @agent-guardrail/mcp-server` by default so zero cloning or manual building is required.

Set `AGENT_GUARDRAIL_ROOT` to your target project directory (or `"."` where supported by your host). This is trusted process configuration, not an argument an agent can override per tool call.

## Quick Setup via npm (`npx` / `pnpm dlx`)

```bash
# Initialize project state interactively
npx @agent-guardrail/cli init --interactive
```

MCP server command configuration across hosts:
- **Command:** `npx`
- **Args:** `["-y", "@agent-guardrail/mcp-server"]`
- **Env:** `{ "AGENT_GUARDRAIL_ROOT": "/ABSOLUTE/PATH/TO/TARGET/PROJECT" }`

## Running from a Local Checkout (Development)

```bash
pnpm install --frozen-lockfile
pnpm build
```

Then replace `"npx", ["-y", "@agent-guardrail/mcp-server"]` with `"node", ["/ABSOLUTE/PATH/TO/agent-guardrail/packages/mcp-server/dist/index.js"]`.

## Claude Code

Use a project `.mcp.json` or `claude mcp add` with a stdio command (`npx -y @agent-guardrail/mcp-server`). The plugin skeleton is in `adapters/claude-code/`; canonical Skills are synced into its `skills/` directory.

## Codex

Add the local stdio MCP server with `codex mcp add` or `[mcp_servers.<name>]` in `~/.codex/config.toml` / a trusted project `.codex/config.toml`; see `examples/platforms/codex-config.toml`. The example plugin skeleton in `adapters/codex/` packages Skills only.

## Cursor

Cursor accepts MCP servers and Skills. It supports Agent Plugins (root `plugin.json`, portable Skills, and `mcp.json` using `npx`) as well as Cursor-specific `.cursor-plugin/plugin.json`.

## Google Antigravity

A native plugin uses `.antigravity-plugin/plugin.json` and may include `mcp_config.json`, Skills, rules, agents, and hooks. Run `agy plugin validate` when available before sharing.

## OpenCode

Configure the local server under `mcp.servers` in `opencode.json`/`opencode.jsonc`, using `type: "local"`, `command: ["npx", "-y", "@agent-guardrail/mcp-server"]`, `cwd: "."`, and `environment.AGENT_GUARDRAIL_ROOT: "."`. Install Skills under `.opencode/skills/<skill-id>/SKILL.md`. See `adapters/opencode/opencode.json`.

## Important limitations

- MCP gives agents access to AgentGuardrail state and controlled operations; it does not intercept every file edit or terminal action performed by every host.
- Native hooks differ by host and must be verified separately.
- Example configuration syntax can change; official platform docs are authoritative.
