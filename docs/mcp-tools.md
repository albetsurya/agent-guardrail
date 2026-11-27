# MCP Tool Contract — MVP

All tools operate only on the configured project root (`AGENT_GUARDRAIL_ROOT`) or the process working directory by default. Never allow an agent to supply an arbitrary filesystem root without trusted user configuration.

## Implemented MVP surface

The TypeScript MCP adapter lives in `packages/mcp-server/src/index.ts` using `@modelcontextprotocol/server@2.4.0` (`McpServer`, `registerTool`, `registerResource`, `registerPrompt`, Zod v4 schemas, and `serveStdio`).

To minimize LLM context-window overhead when installed alongside other MCP servers, AgentGuardrail exposes **6 cohesive, action-grouped tools** (1 read-only + 5 write tools) instead of 26 fine-grained tools.

> **Note:** `user_confirmed` is an attestation supplied by the calling agent; MCP alone cannot prove the actual human interaction. Portable Skills instruct the agent to ask and wait for explicit confirmation first, and platform-native approval controls should be paired when available.

### Read tool (`readOnlyHint: true`)

| Tool | Inputs | Actions / Output |
|---|---|---|
| `guardrail_read` | `target`: `compass` \| `next_action` \| `scope` \| `milestones` \| `tasks` \| `task_context` \| `decisions` \| `handoff` \| `inventory` \| `audit` (default: `compass`), plus optional `task_id`, `milestone_id`, `status`, `query`, `session_id`, `limit`, `include_details`, `include_superseded` | Single read-only state inspector returning project overview, next unblocked task, MVP scope & pending proposals, milestones, tasks, task context with `verification_summary`, immutable decisions, session handoffs, read-only project inventory, or static anti-slop audit. |

### Write tools (`readOnlyHint: false`)

| Tool | Actions (`action` enum) | Guard & Key Inputs |
|---|---|---|
| `guardrail_project` | `initialize`, `save_brief`, `approve_brief`, `save_scope`, `approve_scope` | Root comes strictly from `AGENT_GUARDRAIL_ROOT` / `cwd`. Enforces `overwrite`, optimistic `expected_revision`/`expected_version`, `user_confirmed: true` approval gate, and blocks replacing approved scope. |
| `guardrail_plan` | `create_milestone`, `create_task`, `update_task`, `update_criterion` | Validates `MIL-*` refs, dependency existence & cycle detection (`DEPENDENCY_CYCLE`), single active `in_progress` task, state-machine transitions, and optimistic revisions. Supports `idempotency_key`. |
| `guardrail_scope_guard` | `check_alignment`, `propose_change`, `decide_change`, `record_decision` | `scope_change` automatically creates a `pending_approval` proposal without self-approval. `decide_change` requires `user_confirmed: true`. `record_decision` is append-only with supersession support. Supports `idempotency_key`. |
| `guardrail_verify` | `record_verification`, `complete_task` | Records verification evidence with provenance (`agent_reported`, `host_observed` requiring matching integer `exit_code`, or `human_confirmed`). `complete_task` checks all required criteria, enforces optional `require_trusted`, and returns `verification_summary`. Supports `idempotency_key`. |
| `guardrail_handoff` | _(direct create)_ | `summary`, `next_action`, optional `completed`, `blockers`, `files_changed`, `checks`, `idempotency_key`. Preserves all historical handoffs. |

## Resources & Prompts

- **Resources**:
  - `guardrail://project/compass`
  - `guardrail://project/scope`
  - `guardrail://project/next-action`
  - `guardrail://tasks/{task_id}` (`ResourceTemplate` with dynamic listing)
- **Prompts**:
  - `project-kickoff`
  - `stay-on-track`
  - `verify-and-handoff`
  - `anti-slop-review`
- **Server Instructions**: Sent on `initialize` to guide hosts to read compass/next_action, run alignment checks before scope additions, record real verification proof, and save session handoffs.

## Error codes

- `PROJECT_NOT_INITIALIZED`
- `INVALID_STATE`
- `VALIDATION_ERROR`
- `REVISION_CONFLICT`
- `DEPENDENCY_CYCLE`
- `APPROVAL_REQUIRED`
- `VERIFICATION_REQUIRED`
- `EVIDENCE_NOT_FOUND`
- `PATH_OUTSIDE_PROJECT`
- `CORRUPT_PROJECT_STATE`
- `LOCK_TIMEOUT`
