# Contributing to AgentGuardrail

Thank you for helping improve AgentGuardrail.

## Development Setup

Prerequisites:
- Node.js `>=22.14.0`
- pnpm `>=10.0.0` (via `corepack enable`)

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm verify:release
```

## Project Boundaries

Before proposing or implementing changes, read:
- [docs/product-requirements.md](docs/product-requirements.md)
- [docs/architecture.md](docs/architecture.md)
- [docs/security.md](docs/security.md)
- [docs/decisions.md](docs/decisions.md)
- [AGENTS.md](AGENTS.md)

Key design rules:
- Keep business logic inside `packages/core/`; CLI (`packages/cli/`) and MCP (`packages/mcp-server/`) call core services only.
- Keep project state human-readable, Git-friendly, and local inside `.agentguardrail/`.
- Keep the MCP contract token-efficient (no unapproved tool proliferation) and strictly local-first (no hidden telemetry, network clients, or arbitrary shell spawning in `src/`).
- Canonical Agent Skills live in `skills/`. Run `pnpm skills:sync` after editing skills so `adapters/` stays synchronized (`pnpm skills:check`).
- Add tests with every feature or regression fix, and record material architectural changes in `docs/decisions.md`.

## Pull Request Checklist

1. Run `pnpm check` and `pnpm verify:release` locally and verify all checks pass.
2. Update relevant documentation in `docs/` and `README.md`.
3. Add or update unit/integration tests for changed behavior.
4. Keep diffs focused on one coherent change; avoid unrelated refactors.
5. Do not claim live host verification unless you tested inside a live session of that AI host.
