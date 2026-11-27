## Summary

- What changed and why?

## Scope & Architecture

- [ ] Fits approved requirements in `docs/product-requirements.md` (or includes an ADR / scope note)
- [ ] Keeps business logic in `packages/core/` (CLI/MCP/adapters stay thin)
- [ ] Preserves local-first defaults (no network clients or arbitrary shell spawning in `src/`)

## Verification

Paste the commands you ran and their observed results:

- [ ] `pnpm check`
- [ ] `pnpm build`
- [ ] `pnpm verify:release`
