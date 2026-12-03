# Platform Installation Notes

AgentGuardrail is primarily a local MCP server (`@agent-guardrail/mcp-server`) plus portable Agent Skills (`skills/`). Templates under `examples/platforms/` use `npx -y @agent-guardrail/mcp-server` by default so zero cloning or manual building is required.

Set `AGENT_GUARDRAIL_ROOT` to your target project directory (or `"."` where supported by your host). This is trusted process configuration, not an argument an agent can override per tool call.

## Quick Setup via npm (`npx` / `pnpm dlx`)

```bash
# One-command setup: auto-detect AI hosts, install skills, and safely merge MCP config
npx @agent-guardrail/cli setup

# Non-interactive setup for detected hosts + optional Anti-Slop skills + lifecycle hooks
npx @agent-guardrail/cli setup --yes --with-antislop --with-hooks

# Global user-home install or update
npx @agent-guardrail/cli setup --global --with-antislop --update

# Initialize project state interactively
npx @agent-guardrail/cli init --interactive

# Granular skill management & MCP snippet generation
npx @agent-guardrail/cli skills install --target opencode
npx @agent-guardrail/cli skills install --target claude-code --with-antislop
npx @agent-guardrail/cli skills remove --target claude-code
npx @agent-guardrail/cli mcp-config --target cursor
```

## Installing Canonical & Optional Skills (From Checkout)

From a repository checkout, `scripts/skills.mjs` installs the 4 core workflow skills (`project-kickoff`, `scope-change-review`, `stay-on-track`, `verify-and-handoff`) by default. To include the optional Anti-Slop quality skills (`anti-slop-code`, `anti-slop-copywriting`) adapted under MIT from `miqdadbadjuber/anti-slop`:

```bash
node scripts/skills.mjs list
node scripts/skills.mjs install --target opencode --dest /PATH/TO/TARGET/PROJECT --with-antislop
node scripts/skills.mjs install --target claude-code --dest /PATH/TO/TARGET/PROJECT --skills project-kickoff,anti-slop-code
```

MCP server command configuration across hosts:
- **Command:** `npx`
- **Args:** `["-y", "@agent-guardrail/mcp-server"]`
- **Env:** `{ "AGENT_GUARDRAIL_ROOT": "/ABSOLUTE/PATH/TO/TARGET/PROJECT" }`

## Running from a Local Checkout (Development)

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm native:build
pnpm native:smoke
```

Then replace `"npx", ["-y", "@agent-guardrail/mcp-server"]` with `"node", ["/ABSOLUTE/PATH/TO/agent-guardrail/packages/mcp-server/dist/index.js"]`. The native addon must be built for the local OS/architecture; do not copy a `.node` binary from another platform. The build writes the addon into the matching `packages/native-*` workspace package.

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

- `@agent-guardrail/core` depends on the `@agent-guardrail/native` selector, which declares platform-specific optional dependencies. The selector supports Linux x64 GNU, macOS x64/arm64, and Windows x64 MSVC. npm/pnpm installs the matching optional package; the selector rejects unsupported targets and missing binaries with `NATIVE_ENGINE_UNAVAILABLE`. Linux musl, Linux ARM64, Windows ARM64, and other architectures are not supported by this release candidate.

- MCP gives agents access to AgentGuardrail state and controlled operations; it does not intercept every file edit or terminal action performed by every host.
- Native hooks differ by host and must be verified separately.
- Example configuration syntax can change; official platform docs are authoritative.
