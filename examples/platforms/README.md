# Platform examples

These configuration templates connect your coding agent host to the `@agent-guardrail/mcp-server` package over `stdio` via `npx` (or `pnpm dlx`). Replace `AGENT_GUARDRAIL_ROOT` with your target project path (or `"."` where supported by the host). They are templates for setup and local verification, not proof of marketplace approval.

If running directly from a local git clone instead of npm, replace `"npx", ["-y", "@agent-guardrail/mcp-server"]` with `"node", ["/ABSOLUTE/PATH/TO/agent-guardrail/packages/mcp-server/dist/index.js"]`.

The Codex local stdio example uses the host's `config.toml` format. Codex MCP configuration is separate from packaging a Codex Skills plugin; the adapter's `.codex-plugin/plugin.json` packages the Skills only.
