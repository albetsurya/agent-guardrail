# CLI Specification

Command name: `agent-guard` (run via `npx @agent-guardrail/cli` or `pnpm dlx @agent-guardrail/cli`).

```text
agent-guard init [--name NAME] [--interactive] [--overwrite]
agent-guard doctor [--verbose]
agent-guard repair [--check] [--verbose]
agent-guard status [--verbose]
agent-guard inventory
agent-guard audit [--path DIR] [--include-tests] [--max-files N] [--fail-on-findings]
agent-guard brief show
agent-guard brief set [--outcome ...] [--target-user ...] [--problem ...] [--solution ...] [--journey ...] [--success ...] [--constraint ...] [--assumption ...] [--question ...] [--revision N]
agent-guard brief approve [--confirm] [--revision N]
agent-guard brief validate
agent-guard scope show
agent-guard scope set --in-scope ... [--non-goal ...] [--deferred ...] [--version N]
agent-guard scope propose --title ... --reason ... [--impact ...] [--delta ...]
agent-guard scope approve [PROPOSAL_ID] [--confirm] [--note ...] [--revision N]
agent-guard scope reject PROPOSAL_ID [--confirm] [--note ...] [--revision N]
agent-guard milestone add --title ... --outcome ... [--order N] [--status ...] [--dep ...]
agent-guard milestone list [--status ...]
agent-guard task add --title ... --objective ... --criteria ... --verify ... [--why ...] [--milestone ...] [--path ...] [--risk ...] [--dep ...]
agent-guard task list [--status STATUS] [--milestone MILESTONE]
agent-guard task show TASK_ID [--verbose]
agent-guard task next [--milestone MILESTONE]
agent-guard task start TASK_ID [--reason ...] [--revision N]
agent-guard task review TASK_ID [--revision N]
agent-guard task criterion TASK_ID CRITERION_ID --status pending|satisfied|not_satisfied [--revision N]
agent-guard task verify TASK_ID --method ... --result passed|failed|not_run|human_confirmed --evidence ... [--provenance agent_reported|host_observed|human_confirmed] [--command ...] [--exit-code N] [--output ...]
agent-guard task complete TASK_ID [--revision N] [--require-trusted]
agent-guard decision add --title ... --context ... --rationale ... [--alternative ...] [--consequence ...] [--author ...] [--supersedes ID]
agent-guard decision list [--query ...] [--limit N] [--active-only]
agent-guard alignment check --summary ... --status aligned|needs_clarification|scope_change --rationale ... [--impact ...] [--delta ...]
agent-guard handoff create --summary ... --next-action ... [--completed ...] [--blocker ...] [--file ...] [--check ...]
agent-guard handoff latest
agent-guard handoff list [--limit N]
agent-guard handoff show SESSION_ID
agent-guard export [--format markdown|json]
agent-guard setup [--target HOSTS] [-g|--global] [--update] [-y|--yes] [--with-antislop] [--include-optional] [--write-mcp|--no-write-mcp] [--with-hooks] [--strict-hooks] [--local SERVER_PATH] [--dry-run] [--no-backup]
agent-guard skills list
agent-guard skills install --target claude-code|codex|cursor|antigravity|opencode [--dest DIR] [-g|--global] [--update] [--with-antislop] [--include-optional] [--skills A,B] [--dry-run] [--no-backup]
agent-guard skills remove --target claude-code|codex|cursor|antigravity|opencode [--dest DIR] [-g|--global] [--dry-run] [--no-backup]
agent-guard mcp-config --target claude-code|codex|cursor|antigravity|opencode [--local SERVER_PATH]
```

## CLI UX rules
- No command may silently overwrite project state.
- `init` detects existing `.agentguardrail/` and exits safely unless `--overwrite` is supplied.
- Interactive discovery (`init --interactive`) asks one concise question at a time, explains why it matters, offers defaults, and supports `defer`.
- Approval commands (`brief approve`, `scope approve`, `scope reject`) require interactive confirmation or explicit `--confirm`.
- All commands support `--json` for agent/script use.
- Exit code `0` for success, `1` for general failure, `2` for validation/usage error, `3` for approval required, `4` for corrupted state.
- Default output is human-readable and concise; `--verbose` provides extra details.
