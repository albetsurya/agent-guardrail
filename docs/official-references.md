# Official Integration References

Last checked: 2026-11-26. Re-check provider documentation before each release because host configuration and plugin manifests can change.

## MCP
- MCP TypeScript SDK v2: https://ts.sdk.modelcontextprotocol.io/v2/
- First server / stdio: https://ts.sdk.modelcontextprotocol.io/v2/get-started/first-server.html
- SDK packages: https://ts.sdk.modelcontextprotocol.io/v2/get-started/packages

The v2 first-server guide documents `McpServer`, `registerTool`, Zod v4 `inputSchema`, and `serveStdio`. It also states that stdio protocol messages use stdout; diagnostics must go to stderr.

## Agent hosts
- Claude Code plugins: https://code.claude.com/docs/en/plugins
- Codex MCP configuration: https://learn.chatgpt.com/docs/extend/mcp
- Codex plugins: https://developers.openai.com/api/docs/guides/agents-api/tools/plugins
- Cursor plugins: https://cursor.com/docs/plugins
- Antigravity plugins: https://antigravity.google/docs/plugins
- OpenCode MCP servers: https://opencode.ai/docs/mcp-servers
- OpenCode skills: https://opencode.ai/docs/skills

This reference list records authoritative documentation locations, not proof of an end-to-end installation. See `docs/platform-compatibility.md` for test status.
