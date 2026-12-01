# Testing and Release

## Local quality gates

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm skills:check
pnpm typecheck
pnpm build
pnpm test
pnpm verify:release
```

## Implemented automated coverage
- First-time project initialization, overwrite refusal, and `.agentguardrail/` structure (`packages/core/tests/store.test.ts`).
- Corrupt JSON detection, non-destructive `.backups/` creation, and `doctor` diagnostics (`packages/core/tests/phase1.test.ts`).
- Path traversal IDs, symlinked root, symlinked collection, and symlinked leaf-file rejections (`store.test.ts`, `phase1.test.ts`).
- Task, milestone, and scope state transitions, dependency cycles (`DEPENDENCY_CYCLE`), and reopening reasons (`phase1.test.ts`).
- Scope approval and rejection without human confirmation (`store.test.ts`, `cli.test.ts`, `stdio.test.ts`).
- Required acceptance criteria and verification evidence provenance gate (`store.test.ts`, `cli.test.ts`, `stdio.test.ts`).
- Optimistic revision checks (`REVISION_CONFLICT`), append-only decision supersession, and idempotency keys (`phase1.test.ts`, `stdio.test.ts`).
- In-process mutex serialization, cross-process `.write.lock` contention, and safe manual recovery semantics: existing locks are never auto-reclaimed, even when old or associated with a dead PID (`phase1.test.ts`).
- Interactive & scripted CLI workflow + exit codes `0/1/2/3/4` (`packages/cli/tests/cli.test.ts`).
- End-to-end MCP stdio protocol flow across all 6 consolidated tools, 4 `guardrail://` resources, 3 prompts, and all 5 platform adapter configs (`packages/mcp-server/tests/stdio.test.ts`).
- Canonical skill & hook script sync, selective core vs optional Anti-Slop skill installation, cross-host overlap warnings, dry-run/backup skill installation, advisory and strict lifecycle hook enforcement (`hooks/guardrail-hook.mjs`), adapter JSON validity, security grep checks, and `pnpm pack` tarball checks (`scripts/release.test.ts`, `scripts/verify-release-readiness.mjs`).
- Deterministic Anti-Slop static audit (`AuditService`) and read-only `InventoryService` (`packages/core/tests/phase1.test.ts`, `packages/cli/tests/cli.test.ts`, `packages/mcp-server/tests/stdio.test.ts`).

## Release checklist
- [x] Publishable npm package metadata (`@agent-guardrail/core`, `@agent-guardrail/cli`, `@agent-guardrail/mcp-server`) configured with `publishConfig.access = public`.
- [x] `pnpm-lock.yaml` generated and verified with `--frozen-lockfile`.
- [x] MIT `LICENSE`, `SECURITY.md`, and `CHANGELOG.md` added.
- [x] MCP stdio server end-to-end tests and `pnpm verify:release` tarball smoke tests passed.
- [x] No secrets, local state, or `.env` files included in repository or packed tarballs.
- [x] Linux, macOS, and Windows CI green on GitHub Actions.
- [ ] Publish v0.1.0 packages to npm (`NPM_TOKEN` or manual `npm login`) & tag release.
- [ ] Live interactive verification inside each target host session.

## Storage compatibility note

`StorageOptions.lockStaleMs` remains in the public TypeScript interface so existing callers continue to compile, but it is deprecated and intentionally ignored. Existing lockfiles are never removed automatically, regardless of age or recorded PID. A timeout requires an operator to inspect `.agentguardrail/.write.lock`, verify that the recorded owner is no longer active, and remove the file manually. This is an operational behavior change for deployments that previously depended on automatic stale-lock reclamation.

This policy favors avoiding deletion of a live writer's lock over automatic recovery from an orphaned lock. It does not make path-based filesystem operations race-free against a hostile process running under the same OS account.

## Rust Engine extension gates (planned)

The following checks become required when the Rust workspace and NAPI package are implemented:

```bash
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm --filter @agent-guardrail/native test
pnpm test
pnpm build
```

- Share versioned golden JSON fixtures between Rust evaluator tests and TypeScript integration tests.
- Build and smoke-test each declared NAPI target in CI before publishing.
- Verify that missing native binaries produce an explicit actionable error.
- Keep existing Linux/macOS/Windows TypeScript CI and MCP stdio tests green.
- Benchmark pure Rust evaluation separately from NAPI overhead; publish methodology and results before making performance claims.

These are planned gates, not checks that have already run.

