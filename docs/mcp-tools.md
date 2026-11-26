# MCP Tool Contract — MVP

All tools operate only on the configured project root (`AGENT_GUARDRAIL_ROOT`) or the process working directory by default. Do not allow an agent to supply an arbitrary filesystem root without trusted user configuration.

## Implemented MVP surface

The TypeScript MCP adapter is in `packages/mcp-server/src/index.ts` using `@modelcontextprotocol/server@2.4.0` (`McpServer`, `registerTool`, `registerResource`, `registerPrompt`, Zod v4 schemas, and `serveStdio`). `user_confirmed` is an attestation supplied by the calling agent; MCP alone cannot verify the actual human interaction. The Skill workflow must obtain the user's explicit response first, and platform-native approval controls should be used when available.

### Read tools (`readOnlyHint: true`)

| Tool | Inputs | Output |
|---|---|---|
| `get_project_compass` | optional `include_details` | approved goal, target user, MVP scope, non-goals, current milestone, active task, next action, pending proposal count and optional details |
| `get_next_action` | optional `milestone_id` | one actionable unblocked next step and rationale |
| `get_task_context` | `task_id` | task, milestone, acceptance criteria, allowed paths, dependencies, verification plan, recorded evidence, `verification_summary` and related decisions |
| `list_milestones` | optional `status` | ordered milestones |
| `list_tasks` | optional `milestone`, `status`, `limit` | filtered task list |
| `get_decisions` | optional `query`, `limit`, `include_superseded` | immutable decisions with supersession metadata |
| `get_session_handoff` | optional `session_id` | requested handoff or latest handoff summary and next action |
| `get_latest_handoff` | none | compatibility alias returning the latest session handoff |
| `get_scope` | none | current scope and pending proposals |

### Write tools (`readOnlyHint: false`)

| Tool | Inputs | Guard |
|---|---|---|
| `initialize_project` | `name`, optional `overwrite` | Root comes only from `AGENT_GUARDRAIL_ROOT` / `cwd`; refuses overwrite unless `overwrite=true` |
| `save_project_brief` | optional brief fields, optional `expected_revision` | Progressive draft saves only; checks optimistic revision when supplied |
| `approve_project_brief` | `user_confirmed`, optional `expected_revision` | Explicit human confirmation; brief requires `outcome`, `target_user` and `problem` |
| `save_project_scope` | `in_scope`, `non_goals`, optional `deferred`, `expected_version` | Saves draft only; cannot replace already-approved scope |
| `approve_project_scope` | `user_confirmed`, optional `expected_version` | Explicit human confirmation; requires at least one `in_scope` item |
| `create_milestone` | `title`, `outcome`, optional `order`, `status`, `dependencies`, `idempotency_key` | Validates dependency existence and rejects dependency cycles |
| `create_task` | `title`, `objective`, `acceptance_criteria`, `verification_plan`, optional fields, `idempotency_key` | Validates milestone references (`MIL-*`) and dependency cycles |
| `update_task` | `task_id`, optional mutable fields, `status`, `reason`, `expected_revision` | Enforces dependency cycles, valid transitions, single active task and revision checks |
| `update_task_status` | `task_id`, `status`, optional `reason`, `expected_revision` | Enforces valid transitions, single active task, dependency completion and reopen reason |
| `update_acceptance_criterion` | `task_id`, `criterion_id`, `status`, optional `expected_revision` | Validates criterion ID, status and optimistic revision |
| `record_alignment_check` | `request_summary`, `status`, `rationale`, optional `impact`, `proposed_delta`, `idempotency_key` | `scope_change` automatically creates a `pending_approval` proposal without self-approval |
| `propose_scope_change` | `title`, `reason`, optional `impact`, `proposed_delta`, `idempotency_key` | Always creates `pending_approval` |
| `decide_scope_change` | `proposal_id`, `decision`, `user_confirmed`, optional `note`, `expected_revision` | Only sets `approved`/`rejected`/`deferred` when `user_confirmed=true` |
| `record_decision` | `title`, `context`, `rationale`, optional `alternatives`, `consequences`, `author`, `supersedes_id`, `idempotency_key` | Append-only; supersedes rather than mutating historical decisions |
| `record_verification` | `task_id`, `method`, `result`, `evidence`, optional `provenance` (`agent_reported` \| `host_observed` \| `human_confirmed`), `command`, `exit_code`, `output_excerpt`, `idempotency_key` | Distinguishes `agent_reported` vs `host_observed` (requires integer `exit_code` matching `passed`/`failed`) vs `human_confirmed`; never converts `failed` or `not_run` output into success |
| `complete_task` | `task_id`, optional `expected_revision`, optional `require_trusted` | Requires all required criteria satisfied and valid verification evidence; when `require_trusted=true`, rejects `agent_reported_only`; returns `verification_summary` |
| `create_session_handoff` | `summary`, `next_action`, optional `completed`, `blockers`, `files_changed`, `checks`, `idempotency_key` | Preserves all previous handoffs |

## Resources & Prompts

- Resources: `compass://project/compass`, `compass://project/scope`, `compass://project/next-action`, and `compass://tasks/{task_id}` (`ResourceTemplate` with dynamic listing).
- Prompts: `project-kickoff`, `stay-on-track`, and `verify-and-handoff`.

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
