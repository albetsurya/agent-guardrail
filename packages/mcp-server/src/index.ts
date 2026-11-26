#!/usr/bin/env node
import { CompassError, type Milestone, ProjectStore, resolveProjectRoot, type Task } from '@agent-guardrail/core';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';

const milestoneStatusSchema = z.enum(['planned', 'active', 'completed', 'cancelled']);
const taskStatusSchema = z.enum(['backlog', 'ready', 'in_progress', 'review', 'blocked', 'done', 'cancelled']);
const criterionStatusSchema = z.enum(['pending', 'satisfied', 'not_satisfied']);
const verificationResultSchema = z.enum(['passed', 'failed', 'not_run', 'human_confirmed']);
const verificationProvenanceSchema = z.enum(['agent_reported', 'host_observed', 'human_confirmed']);
const decisionSchema = z.enum(['approved', 'rejected', 'deferred']);
const alignmentStatusSchema = z.enum(['aligned', 'needs_clarification', 'scope_change']);

const READ_ONLY_ANNOTATIONS = { readOnlyHint: true, idempotentHint: true, openWorldHint: false } as const;
const WRITE_ANNOTATIONS = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

function store(): ProjectStore {
  return new ProjectStore(resolveProjectRoot());
}

function ok(value: unknown) {
  const text = JSON.stringify(value, null, 2);
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return {
      content: [{ type: 'text' as const, text }],
      structuredContent: value as Record<string, unknown>,
    };
  }
  return { content: [{ type: 'text' as const, text }] };
}

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : 'Unknown AgentGuardrail error.';
  const code = error instanceof CompassError ? error.code : 'INTERNAL_ERROR';
  return {
    content: [{ type: 'text' as const, text: JSON.stringify({ ok: false, code, error: message }) }],
    isError: true,
  };
}

async function run<T>(operation: () => Promise<T>) {
  try {
    return ok(await operation());
  } catch (error) {
    return fail(error);
  }
}

function jsonResource(uri: URL, payload: unknown) {
  return {
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

export function createServer(): McpServer {
  const server = new McpServer({ name: 'AgentGuardrail', version: '0.1.0' });

  // --- Read tools ---

  server.registerTool(
    'get_project_compass',
    {
      description:
        'Read the approved project goal, target user, MVP scope, current milestone, active task, next action and pending scope proposals.',
      inputSchema: z.object({ include_details: z.boolean().optional() }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ include_details }) => run(() => store().compass(Boolean(include_details))),
  );

  server.registerTool(
    'get_scope',
    {
      description: 'Read the current MVP scope, non-goals, deferred ideas, and pending scope proposals.',
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => run(() => store().getScopeWithProposals()),
  );

  server.registerTool(
    'get_task_context',
    {
      description:
        'Read a task together with its milestone, acceptance criteria, allowed paths, dependencies, verification evidence, and related decisions.',
      inputSchema: z.object({ task_id: z.string().min(1) }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ task_id }) => run(() => store().getTaskContext(task_id)),
  );

  server.registerTool(
    'get_next_action',
    {
      description: 'Return one actionable next step and rationale so the coding agent stays focused on a small slice.',
      inputSchema: z.object({ milestone_id: z.string().optional() }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ milestone_id }) =>
      run(async () => {
        const next = await store().getNextAction(milestone_id);
        return next ?? { message: 'No ready task exists. Ask the user what outcome should be tackled next.' };
      }),
  );

  server.registerTool(
    'list_milestones',
    {
      description: 'List ordered project milestones, optionally filtered by status.',
      inputSchema: z.object({ status: milestoneStatusSchema.optional() }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ status }) => run(() => store().listMilestones(status as Milestone['status'] | undefined)),
  );

  server.registerTool(
    'list_tasks',
    {
      description: 'List project tasks, optionally filtered by milestone or status.',
      inputSchema: z.object({
        milestone: z.string().optional(),
        status: taskStatusSchema.optional(),
        limit: z.number().int().positive().optional(),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ milestone, status, limit }) =>
      run(async () => {
        const tasks = await store().listTasks(status as Task['status'] | undefined, milestone);
        return limit === undefined ? tasks : tasks.slice(0, limit);
      }),
  );

  server.registerTool(
    'get_decisions',
    {
      description: 'Retrieve immutable project decisions with optional query filtering and supersession status.',
      inputSchema: z.object({
        query: z.string().optional(),
        limit: z.number().int().positive().optional(),
        include_superseded: z.boolean().optional(),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ query, limit, include_superseded }) =>
      run(() =>
        store().getDecisions({
          ...(query === undefined ? {} : { query }),
          ...(limit === undefined ? {} : { limit }),
          ...(include_superseded === undefined ? {} : { includeSuperseded: include_superseded }),
        }),
      ),
  );

  server.registerTool(
    'get_session_handoff',
    {
      description: 'Retrieve a specific session handoff by session_id, or the latest handoff if omitted.',
      inputSchema: z.object({ session_id: z.string().min(1).optional() }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ session_id }) =>
      run(async () => {
        if (session_id) return store().getHandoff(session_id);
        return (await store().latestHandoff()) ?? { message: 'No previous handoff exists.' };
      }),
  );

  server.registerTool(
    'get_latest_handoff',
    {
      description: 'Retrieve the latest cross-agent session handoff.',
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => run(async () => (await store().latestHandoff()) ?? { message: 'No previous handoff exists.' }),
  );

  // --- Write tools ---

  server.registerTool(
    'initialize_project',
    {
      description:
        'Initialize AgentGuardrail inside the configured project root. Refuses to overwrite existing state unless overwrite=true.',
      inputSchema: z.object({
        name: z.string().min(1).max(100),
        overwrite: z.boolean().optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ name, overwrite }) => run(() => store().initialize(name, Boolean(overwrite))),
  );

  server.registerTool(
    'save_project_brief',
    {
      description:
        'Save progressive draft updates to the project brief. It remains unapproved until the human explicitly approves it.',
      inputSchema: z.object({
        outcome: z.string().optional(),
        target_user: z.string().optional(),
        problem: z.string().optional(),
        proposed_solution: z.string().optional(),
        primary_journey: z.array(z.string()).optional(),
        success_criteria: z.array(z.string()).optional(),
        constraints: z.array(z.string()).optional(),
        assumptions: z.array(z.string()).optional(),
        open_questions: z.array(z.string()).optional(),
        expected_revision: z.number().int().positive().optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ expected_revision, ...fields }) => run(() => store().saveBrief(fields, expected_revision)),
  );

  server.registerTool(
    'approve_project_brief',
    {
      description: 'Approve a draft brief only after the user has explicitly confirmed the exact brief.',
      inputSchema: z.object({
        user_confirmed: z.boolean(),
        expected_revision: z.number().int().positive().optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ user_confirmed, expected_revision }) => run(() => store().approveBrief(user_confirmed, expected_revision)),
  );

  server.registerTool(
    'save_project_scope',
    {
      description: 'Save a draft MVP boundary with in-scope items, non-goals and deferred ideas.',
      inputSchema: z.object({
        in_scope: z.array(z.string()),
        non_goals: z.array(z.string()),
        deferred: z.array(z.string()).optional(),
        expected_version: z.number().int().positive().optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ in_scope, non_goals, deferred, expected_version }) =>
      run(() => store().saveScope(in_scope, non_goals, deferred ?? [], expected_version)),
  );

  server.registerTool(
    'approve_project_scope',
    {
      description: 'Approve the current MVP boundary only after the user has explicitly confirmed it.',
      inputSchema: z.object({
        user_confirmed: z.boolean(),
        expected_version: z.number().int().positive().optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ user_confirmed, expected_version }) => run(() => store().approveScope(user_confirmed, expected_version)),
  );

  server.registerTool(
    'create_milestone',
    {
      description: 'Create an ordered milestone with outcome and dependency validation.',
      inputSchema: z.object({
        title: z.string().min(1).max(160),
        outcome: z.string().min(1),
        order: z.number().int().positive().optional(),
        status: milestoneStatusSchema.optional(),
        dependencies: z.array(z.string()).optional(),
        idempotency_key: z.string().min(1).max(128).optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ idempotency_key, ...args }) =>
      run(() =>
        store().withIdempotency('create_milestone', idempotency_key, () =>
          store().createMilestone({
            title: args.title,
            outcome: args.outcome,
            ...(args.order === undefined ? {} : { order: args.order }),
            ...(args.status === undefined ? {} : { status: args.status }),
            ...(args.dependencies === undefined ? {} : { dependencies: args.dependencies }),
          }),
        ),
      ),
  );

  server.registerTool(
    'create_task',
    {
      description: 'Create a focused task with an objective, acceptance criteria and a verification plan.',
      inputSchema: z.object({
        title: z.string().min(1).max(160),
        objective: z.string().min(1),
        why: z.string().optional(),
        milestone: z.string().optional(),
        acceptance_criteria: z.array(z.string()).min(1),
        verification_plan: z.array(z.string()).min(1),
        allowed_paths: z.array(z.string()).optional(),
        risk: z.enum(['low', 'medium', 'high']).optional(),
        dependencies: z.array(z.string()).optional(),
        idempotency_key: z.string().min(1).max(128).optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ idempotency_key, ...args }) =>
      run(() =>
        store().withIdempotency('create_task', idempotency_key, () =>
          store().createTask({
            title: args.title,
            objective: args.objective,
            ...(args.why === undefined ? {} : { why: args.why }),
            ...(args.milestone === undefined ? {} : { milestone: args.milestone }),
            acceptanceCriteria: args.acceptance_criteria,
            verificationPlan: args.verification_plan,
            ...(args.allowed_paths === undefined ? {} : { allowedPaths: args.allowed_paths }),
            ...(args.risk === undefined ? {} : { risk: args.risk }),
            ...(args.dependencies === undefined ? {} : { dependencies: args.dependencies }),
          }),
        ),
      ),
  );

  server.registerTool(
    'update_task',
    {
      description: 'Update mutable task fields and/or status with dependency-cycle and state-machine enforcement.',
      inputSchema: z.object({
        task_id: z.string().min(1),
        title: z.string().min(1).max(160).optional(),
        objective: z.string().min(1).optional(),
        why: z.string().optional(),
        milestone: z.string().optional(),
        allowed_paths: z.array(z.string()).optional(),
        verification_plan: z.array(z.string()).min(1).optional(),
        risk: z.enum(['low', 'medium', 'high']).optional(),
        dependencies: z.array(z.string()).optional(),
        status: taskStatusSchema.optional(),
        reason: z.string().optional(),
        expected_revision: z.number().int().positive().optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ task_id, status, reason, expected_revision, ...patch }) =>
      run(() => {
        const s = store();
        return s.storage.withWriteLock(async () => {
          const hasFieldPatch =
            patch.title !== undefined ||
            patch.objective !== undefined ||
            patch.why !== undefined ||
            patch.milestone !== undefined ||
            patch.allowed_paths !== undefined ||
            patch.verification_plan !== undefined ||
            patch.risk !== undefined ||
            patch.dependencies !== undefined;

          let current = await s.getTask(task_id);
          let nextExpected = expected_revision;

          if (hasFieldPatch) {
            current = await s.updateTask(
              task_id,
              {
                ...(patch.title === undefined ? {} : { title: patch.title }),
                ...(patch.objective === undefined ? {} : { objective: patch.objective }),
                ...(patch.why === undefined ? {} : { why: patch.why }),
                ...(patch.milestone === undefined ? {} : { milestone: patch.milestone }),
                ...(patch.allowed_paths === undefined ? {} : { allowedPaths: patch.allowed_paths }),
                ...(patch.verification_plan === undefined ? {} : { verificationPlan: patch.verification_plan }),
                ...(patch.risk === undefined ? {} : { risk: patch.risk }),
                ...(patch.dependencies === undefined ? {} : { dependencies: patch.dependencies }),
              },
              nextExpected,
            );
            nextExpected = current.revision;
          }

          if (status !== undefined) {
            current = await s.updateTaskStatus(task_id, status, {
              ...(reason === undefined ? {} : { reason }),
              ...(nextExpected === undefined ? {} : { expectedRevision: nextExpected }),
            });
          }

          return current;
        });
      }),
  );

  server.registerTool(
    'update_task_status',
    {
      description:
        'Move a task through a valid state transition. Completion is rejected until verification gates pass.',
      inputSchema: z.object({
        task_id: z.string().min(1),
        status: taskStatusSchema,
        reason: z.string().optional(),
        expected_revision: z.number().int().positive().optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ task_id, status, reason, expected_revision }) =>
      run(() =>
        store().updateTaskStatus(task_id, status, {
          ...(reason === undefined ? {} : { reason }),
          ...(expected_revision === undefined ? {} : { expectedRevision: expected_revision }),
        }),
      ),
  );

  server.registerTool(
    'update_acceptance_criterion',
    {
      description: 'Update one task acceptance criterion based on actual work or human verification.',
      inputSchema: z.object({
        task_id: z.string().min(1),
        criterion_id: z.string().min(1),
        status: criterionStatusSchema,
        expected_revision: z.number().int().positive().optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ task_id, criterion_id, status, expected_revision }) =>
      run(() => store().updateAcceptanceCriterion(task_id, criterion_id, status, expected_revision)),
  );

  server.registerTool(
    'record_alignment_check',
    {
      description:
        'Record whether a new request is aligned, needs_clarification, or scope_change. A scope_change automatically creates a pending proposal without self-approving.',
      inputSchema: z.object({
        request_summary: z.string().min(1),
        status: alignmentStatusSchema,
        rationale: z.string().min(1),
        impact: z.string().optional(),
        proposed_delta: z.array(z.string()).optional(),
        idempotency_key: z.string().min(1).max(128).optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ request_summary, status, rationale, impact, proposed_delta, idempotency_key }) =>
      run(() =>
        store().withIdempotency('record_alignment_check', idempotency_key, () =>
          store().recordAlignmentCheck({
            requestSummary: request_summary,
            status,
            rationale,
            ...(impact === undefined ? {} : { impact }),
            ...(proposed_delta === undefined ? {} : { proposedDelta: proposed_delta }),
          }),
        ),
      ),
  );

  server.registerTool(
    'propose_scope_change',
    {
      description: 'Create a pending scope-change proposal. The agent cannot approve its own proposal.',
      inputSchema: z.object({
        title: z.string().min(1),
        reason: z.string().min(1),
        impact: z.string().optional(),
        proposed_delta: z.array(z.string()).optional(),
        idempotency_key: z.string().min(1).max(128).optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ title, reason, impact, proposed_delta, idempotency_key }) =>
      run(() =>
        store().withIdempotency('propose_scope_change', idempotency_key, () =>
          store().proposeScopeChange(title, reason, impact, proposed_delta),
        ),
      ),
  );

  server.registerTool(
    'decide_scope_change',
    {
      description: 'Record an approve, reject or defer decision only after explicit human confirmation.',
      inputSchema: z.object({
        proposal_id: z.string().min(1),
        decision: decisionSchema,
        user_confirmed: z.boolean(),
        note: z.string().optional(),
        expected_revision: z.number().int().positive().optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ proposal_id, decision, user_confirmed, note, expected_revision }) =>
      run(() => store().decideScopeChange(proposal_id, decision, user_confirmed, note, expected_revision)),
  );

  server.registerTool(
    'record_decision',
    {
      description: 'Append an immutable decision record. Supersede historical decisions rather than rewriting them.',
      inputSchema: z.object({
        title: z.string().min(1).max(160),
        context: z.string().min(1),
        rationale: z.string().min(1),
        alternatives: z.array(z.string()).optional(),
        consequences: z.array(z.string()).optional(),
        author: z.string().optional(),
        supersedes_id: z.string().optional(),
        idempotency_key: z.string().min(1).max(128).optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ idempotency_key, supersedes_id, ...rest }) =>
      run(() =>
        store().withIdempotency('record_decision', idempotency_key, () =>
          store().recordDecision({
            ...rest,
            ...(supersedes_id === undefined ? {} : { supersedesId: supersedes_id }),
          }),
        ),
      ),
  );

  server.registerTool(
    'record_verification',
    {
      description:
        'Record verification method, result, evidence, and provenance (agent_reported, host_observed with exit_code, or human_confirmed). Never claim an unrun check passed.',
      inputSchema: z.object({
        task_id: z.string().min(1),
        method: z.string().min(1),
        result: verificationResultSchema,
        evidence: z.string().min(1),
        provenance: verificationProvenanceSchema.optional(),
        command: z.string().min(1).optional(),
        exit_code: z.number().int().optional(),
        output_excerpt: z.string().min(1).max(4000).optional(),
        idempotency_key: z.string().min(1).max(128).optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ task_id, method, result, evidence, provenance, command, exit_code, output_excerpt, idempotency_key }) =>
      run(() =>
        store().withIdempotency('record_verification', idempotency_key, () =>
          store().recordVerification(task_id, method, result, evidence, {
            ...(provenance === undefined ? {} : { provenance }),
            ...(command === undefined ? {} : { command }),
            ...(exit_code === undefined ? {} : { exitCode: exit_code }),
            ...(output_excerpt === undefined ? {} : { outputExcerpt: output_excerpt }),
          }),
        ),
      ),
  );

  server.registerTool(
    'complete_task',
    {
      description:
        'Mark a task done only when all required acceptance criteria and verification evidence exist. Includes verification provenance summary.',
      inputSchema: z.object({
        task_id: z.string().min(1),
        expected_revision: z.number().int().positive().optional(),
        require_trusted: z.boolean().optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ task_id, expected_revision, require_trusted }) =>
      run(async () => {
        const s = store();
        const completed = await s.completeTask(task_id, expected_revision, {
          ...(require_trusted === undefined ? {} : { requireTrusted: require_trusted }),
        });
        const verificationSummary = await s.summarizeVerifications(task_id);
        return { ...completed, verification_summary: verificationSummary };
      }),
  );

  server.registerTool(
    'create_session_handoff',
    {
      description: 'Save a concise handoff so another AI agent or future session can resume with project context.',
      inputSchema: z.object({
        summary: z.string().min(1),
        next_action: z.string().min(1),
        completed: z.array(z.string()).optional(),
        blockers: z.array(z.string()).optional(),
        files_changed: z.array(z.string()).optional(),
        checks: z.array(z.string()).optional(),
        idempotency_key: z.string().min(1).max(128).optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ summary, next_action, completed, blockers, files_changed, checks, idempotency_key }) =>
      run(() =>
        store().withIdempotency('create_session_handoff', idempotency_key, () =>
          store().createHandoff({
            summary,
            nextAction: next_action,
            ...(completed === undefined ? {} : { completed }),
            ...(blockers === undefined ? {} : { blockers }),
            ...(files_changed === undefined ? {} : { filesChanged: files_changed }),
            ...(checks === undefined ? {} : { checks }),
          }),
        ),
      ),
  );

  // --- Resources ---

  server.registerResource(
    'project-compass',
    'compass://project/compass',
    {
      title: 'AgentGuardrail Project Compass',
      description: 'Approved goal, target user, scope summary, active task, and next action.',
      mimeType: 'application/json',
    },
    async (uri) => jsonResource(uri, await store().compass(true)),
  );

  server.registerResource(
    'project-scope',
    'compass://project/scope',
    {
      title: 'AgentGuardrail Scope Boundary',
      description: 'Current MVP inclusions, non-goals, deferred items, and pending proposals.',
      mimeType: 'application/json',
    },
    async (uri) => jsonResource(uri, await store().getScopeWithProposals()),
  );

  server.registerResource(
    'next-action',
    'compass://project/next-action',
    {
      title: 'AgentGuardrail Next Action',
      description: 'Single recommended next task and rationale.',
      mimeType: 'application/json',
    },
    async (uri) =>
      jsonResource(
        uri,
        (await store().getNextAction()) ?? {
          message: 'No ready task exists. Ask the user what outcome to tackle next.',
        },
      ),
  );

  server.registerResource(
    'task-context',
    new ResourceTemplate('compass://tasks/{task_id}', {
      list: async () => {
        const tasks = await store()
          .listTasks()
          .catch(() => []);
        return {
          resources: tasks.map((task) => ({
            uri: `compass://tasks/${task.id}`,
            name: `${task.id}: ${task.title}`,
            description: `[${task.status}] ${task.objective}`,
            mimeType: 'application/json',
          })),
        };
      },
    }),
    {
      title: 'AgentGuardrail Task Context',
      description: 'Full task details, acceptance criteria, evidence, and related decisions.',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      const rawId = variables.task_id;
      const taskId = Array.isArray(rawId) ? (rawId[0] ?? '') : (rawId ?? '');
      return jsonResource(uri, await store().getTaskContext(taskId));
    },
  );

  // --- Prompts ---

  server.registerPrompt(
    'project-kickoff',
    {
      title: 'Guided Project Kickoff',
      description: 'Turn a rough idea into an approved brief, MVP boundary, and first task one question at a time.',
    },
    () => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: [
              'Start AgentGuardrail discovery.',
              '1. Check get_project_compass; if uninitialized, confirm with the user and call initialize_project.',
              '2. Ask one concise plain-language question at a time (outcome, target user, problem, primary journey, constraints).',
              '3. Save drafts via save_project_brief and save_project_scope, and ask for explicit approval before calling approve_project_brief or approve_project_scope.',
              '4. Create the first milestone (create_milestone), a small set of initial tasks (create_task), and finish with get_next_action.',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'stay-on-track',
    {
      title: 'Stay on Track',
      description: 'Check project compass, classify new requests, and work on one focused slice.',
    },
    () => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: [
              'Before making substantial code changes:',
              '1. Call get_project_compass and get_next_action.',
              '2. Compare any new request against the approved brief and scope.',
              '3. Call record_alignment_check. If status is scope_change, explain the impact and ask the human for approval via decide_scope_change instead of expanding scope silently.',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'verify-and-handoff',
    {
      title: 'Verify and Handoff',
      description: 'Record real check evidence, pass the completion gate, and save a cross-agent handoff.',
    },
    () => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: [
              'Before declaring work complete or switching agents:',
              '1. Inspect actual test/check results. Never mark unrun checks as passed.',
              '2. Record verification via record_verification and update criteria via update_acceptance_criterion.',
              '3. Call complete_task, then save a concise handoff via create_session_handoff with exactly one next_action.',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  return server;
}

const noAutostart = process.env.AGENT_GUARDRAIL_MCP_NO_AUTOSTART ?? process.env.BUILD_COMPASS_MCP_NO_AUTOSTART;
if (noAutostart !== '1') {
  void serveStdio(createServer);
  console.error('AgentGuardrail MCP server started on stdio. Logs are sent to stderr.');
}
