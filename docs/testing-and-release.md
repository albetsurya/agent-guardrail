# Testing and Release

## Local quality gates

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm skills:check
pnpm typecheck
pnpm build
pnpm native:build
pnpm native:smoke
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

## Finalize the v0.1.4 stack

After merge approval, integrate the branches in the order below. Preserve commit ancestry with GitHub's merge-commit method. After each merge, retarget the next PR to `main`, then check its diff and CI against the new base. Keep the predecessor branches available until their child PRs have been retargeted.

| Order | PR | Change |
| --- | --- | --- |
| 1 | [#6](https://github.com/albetsurya/agent-guardrail/pull/6) | Pure Rust domain and policy evaluator |
| 2 | [#11](https://github.com/albetsurya/agent-guardrail/pull/11) | Core-owned terminal approval boundary |
| 3 | [#12](https://github.com/albetsurya/agent-guardrail/pull/12) | Request-bound idempotency and adversarial regression tests |
| 4 | [#14](https://github.com/albetsurya/agent-guardrail/pull/14) | Rust policy evaluator wired into Core |
| 5 | [#15](https://github.com/albetsurya/agent-guardrail/pull/15) | Native platform selector and npm package split |
| 6 | Release preparation | Four-platform bundle, ordered publication, and consumer smoke tests |

Wait for the assembled release rehearsal and the CI checks on the final `main` commit. The intermediate PRs may contain the same `0.1.4` package version and predate the final release workflow. Create and push the release tag only on the final release-ready commit after publication approval.

## Rehearse and publish

1. Use the **Release Bundles** run on the release-preparation PR to rehearse packaging. The workflow builds on Ubuntu 22.04 x64, macOS Intel, macOS Apple Silicon, and Windows x64. Each job verifies the npm tarballs and uses them in a clean install to exercise the native evaluator, CLI version, and MCP handshake. Download the assembled bundle and verify it with `sha256sum --check SHA256SUMS.txt`.
2. Verify that the repository's `NPM_TOKEN` can publish all eight packages in the `@agent-guardrail` scope, including the five new package names.
3. After approval, push `v0.1.4` on the final `main` commit. A tag push enables publishing after the build and bundle checks. The job uploads the four native binaries first, followed by `@agent-guardrail/native`, `@agent-guardrail/core`, `@agent-guardrail/cli`, and `@agent-guardrail/mcp-server`. Each upload must become visible on npm before the next begins.
4. The workflow installs CLI and MCP at the tagged version from public npm on each supported platform, with optional dependencies enabled. It creates the GitHub Release with npm tarballs, adapter bundles, and checksums after all four registry checks pass.

If publication is interrupted, rerun the failed jobs in the same tag workflow so they use the original verified bundle. The publisher skips an existing npm version only when its integrity hash matches the bundled tarball. A different hash blocks the run. Preserve the original tag and bundle for investigation if the hashes differ. Manual **Release Bundles** dispatch is a publishing operation. Run it from the current `main` commit with an existing release tag that matches the workspace version. Build and pack jobs use the exact tagged commit, and the publisher verifies existing npm versions against those tarballs.

## Storage compatibility note

`StorageOptions.lockStaleMs` remains in the public TypeScript interface so existing callers continue to compile, but it is deprecated and intentionally ignored. Existing lockfiles are never removed automatically, regardless of age or recorded PID. A timeout requires an operator to inspect `.agentguardrail/.write.lock`, verify that the recorded owner is no longer active, and remove the file manually. This is an operational behavior change for deployments that previously depended on automatic stale-lock reclamation.

This policy favors avoiding deletion of a live writer's lock over automatic recovery from an orphaned lock. It does not make path-based filesystem operations race-free against a hostile process running under the same OS account.

## Rust workspace checks

```bash
cargo fmt --manifest-path rust/Cargo.toml --all -- --check
cargo clippy --manifest-path rust/Cargo.toml --locked --workspace --all-targets -- -D warnings
cargo test --manifest-path rust/Cargo.toml --locked --workspace
```

The Rust policy tests and the Node integration checks cover the versioned policy contract. Keep the native addon, package verification, and consumer smoke tests green on each declared target. Benchmark pure Rust evaluation and NAPI overhead separately before making performance claims.
