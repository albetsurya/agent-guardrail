# Testing and Release

## Local quality gates

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm skills:check
pnpm typecheck
pnpm test
pnpm build
```

## Implemented automated coverage
- First-time project initialization, overwrite refusal, and `.agentguardrail/` structure (`packages/core/tests/store.test.ts`).
- Corrupt JSON detection, non-destructive `.backups/` creation, and `doctor` diagnostics (`packages/core/tests/phase1.test.ts`).
- Path traversal IDs, symlinked root, symlinked collection, and symlinked leaf-file rejections (`store.test.ts`, `phase1.test.ts`).
- Task, milestone, and scope state transitions, dependency cycles (`DEPENDENCY_CYCLE`), and reopening reasons (`phase1.test.ts`).
- Scope approval and rejection without human confirmation (`store.test.ts`, `cli.test.ts`, `stdio.test.ts`).
- Required acceptance criteria and verification evidence gate (`store.test.ts`, `cli.test.ts`, `stdio.test.ts`).
- Optimistic revision checks (`REVISION_CONFLICT`), append-only decision supersession, and idempotency keys (`phase1.test.ts`, `stdio.test.ts`).
- In-process mutex serialization, cross-process `.write.lock` contention, and stale lock recovery (`phase1.test.ts`).
- Interactive & scripted CLI workflow + exit codes `0/1/2/3/4` (`packages/cli/tests/cli.test.ts`).
- End-to-end MCP stdio protocol flow (`initialize` → `brief` → `approve` → `scope` → `milestone` → `task` → `verify` → `complete` → `handoff`, Resources, Prompts) (`packages/mcp-server/tests/stdio.test.ts`).
- Canonical skill sync, dry-run/backup skill installation, adapter JSON validity, security grep checks, and `pnpm pack` tarball checks (`scripts/release.test.ts`).

## Release checklist
- [x] Package names verified for availability (`agent-guardrail` / `@agent-guardrail/*`).
- [x] `pnpm-lock.yaml` generated and verified with `--frozen-lockfile`.
- [x] MIT `LICENSE` added.
- [x] MCP stdio server end-to-end tests and `pnpm pack` tarball smoke tests passed on Linux.
- [x] No secrets, local state or `.env` files included in repository or packed tarballs.
- [ ] Linux, macOS and Windows CI green on GitHub Actions.
- [ ] Live interactive verification inside each target host session.
