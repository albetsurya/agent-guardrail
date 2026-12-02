#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import {
  ApprovalRequiredError,
  GuardrailError,
  type Milestone,
  ProjectStore,
  resolveProjectRoot,
  type Task,
  ValidationError,
} from '@agent-guardrail/core';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';

const mcpPackage = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

const readTargetSchema = z.enum([
  'compass',
  'next_action',
  'scope',
  'milestones',
  'tasks',
  'task_context',
  'decisions',
  'handoff',
  'inventory',
  'audit',
]);
const milestoneStatusSchema = z.enum(['planned', 'active', 'completed', 'cancelled']);
const taskStatusSchema = z.enum(['backlog', 'ready', 'in_progress', 'review', 'blocked', 'done', 'cancelled']);
const criterionStatusSchema = z.enum(['pending', 'satisfied', 'not_satisfied']);
const verificationResultSchema = z.enum(['passed', 'failed', 'not_run', 'human_confirmed']);
const verificationProvenanceSchema = z.enum(['agent_reported', 'host_observed', 'human_confirmed']);
const decisionSchema = z.enum(['approved', 'rejected', 'deferred']);
const alignmentStatusSchema = z.enum(['aligned', 'needs_clarification', 'scope_change']);

// Declare every MCP risk hint explicitly so hosts do not have to infer defaults.
const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

// Project initialization/brief/scope actions can replace existing project state.
const PROJECT_WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
} as const;

// Planning can overwrite existing task fields, statuses, and acceptance criteria.
const PLAN_WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
} as const;

// Scope decisions are append-oriented/state transitions; no existing history is deleted.
const SCOPE_WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

// Verification evidence is recorded and task completion is a non-destructive state transition.
const VERIFY_WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

// Handoffs are retained as append-only history.
const HANDOFF_WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

function store(): ProjectStore {
  return new ProjectStore(resolveProjectRoot());
}

export function rejectMcpHumanApproval(action: string): never {
  throw new ApprovalRequiredError('MCP action "' + action + '" cannot approve human-governed changes. Use the interactive AgentGuardrail CLI to obtain explicit human approval.');
}

function requireField<T>(value: T | undefined, field: string, action: string): T {
  if (value === undefined) {
    throw new ValidationError(`${field} is required for action "${action}".`);
  }
  return value;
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
  const code = error instanceof GuardrailError ? error.code : 'INTERNAL_ERROR';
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

const SERVER_INSTRUCTIONS = [
  'Use AgentGuardrail as the project compass before substantial edits.',
  '1. Read state with guardrail_read (target="compass" or "next_action", or "inventory" before initializing an existing codebase).',
  '2. Evaluate new feature requests with guardrail_scope_guard (action="check_alignment"). MCP callers cannot approve briefs, scopes, or scope changes; use the interactive CLI for human approval.',
  '3. Record real verification evidence via guardrail_verify before calling complete_task, and save a concise handoff via guardrail_handoff before ending a session.',
].join(' ');

export function createServer(): McpServer {
  const server = new McpServer(
    { name: 'AgentGuardrail', version: mcpPackage.version },
    { instructions: SERVER_INSTRUCTIONS },
  );

  // --- 1. Read tool ---

  server.registerTool(
    'guardrail_read',
    {
      description:
        'Read AgentGuardrail project state: compass (default), next_action, scope, milestones, tasks, task_context, decisions, handoff, inventory, or static anti-slop audit.',
      inputSchema: z.object({
        target: readTargetSchema.optional(),
        task_id: z.string().min(1).optional(),
        milestone_id: z.string().optional(),
        status: z.string().optional(),
        query: z.string().optional(),
        session_id: z.string().min(1).optional(),
        limit: z.number().int().positive().optional(),
        include_details: z.boolean().optional(),
        include_superseded: z.boolean().optional(),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({
      target = 'compass',
      task_id,
      milestone_id,
      status,
      query,
      session_id,
      limit,
      include_details,
      include_superseded,
    }) =>
      run(async () => {
        const s = store();
        switch (target) {
          case 'compass':
            return s.compass(Boolean(include_details));
          case 'next_action': {
            const next = await s.getNextAction(milestone_id);
            return next ?? { message: 'No ready task exists. Ask the user what outcome should be tackled next.' };
          }
          case 'scope':
            return s.getScopeWithProposals();
          case 'milestones': {
            const parsedStatus = status ? milestoneStatusSchema.parse(status) : undefined;
            return s.listMilestones(parsedStatus as Milestone['status'] | undefined);
          }
          case 'tasks': {
            const parsedStatus = status ? taskStatusSchema.parse(status) : undefined;
            const tasks = await s.listTasks(parsedStatus as Task['status'] | undefined, milestone_id);
            return limit === undefined ? tasks : tasks.slice(0, limit);
          }
          case 'task_context':
            return s.getTaskContext(requireField(task_id, 'task_id', target));
          case 'decisions':
            return s.getDecisions({
              ...(query === undefined ? {} : { query }),
              ...(limit === undefined ? {} : { limit }),
              ...(include_superseded === undefined ? {} : { includeSuperseded: include_superseded }),
            });
          case 'handoff':
            if (session_id) return s.getHandoff(session_id);
            return (await s.latestHandoff()) ?? { message: 'No previous handoff exists.' };
          case 'inventory':
            return s.inventory();
          case 'audit':
            return s.audit({
              ...(query === undefined ? {} : { targetPath: query }),
              ...(limit === undefined ? {} : { maxFindings: limit }),
            });
        }
      }),
  );

  // --- 2. Project initialization, brief, and scope ---

  server.registerTool(
    'guardrail_project',
    {
      description: 'Initialize a project or draft the project brief and MVP scope boundary. Approval is intentionally unavailable through MCP; use the interactive CLI.',
      inputSchema: z.object({
        action: z.enum(['initialize', 'save_brief', 'approve_brief', 'save_scope', 'approve_scope']),
        name: z.string().min(1).max(100).optional(),
        overwrite: z.boolean().optional(),
        outcome: z.string().optional(),
        target_user: z.string().optional(),
        problem: z.string().optional(),
        proposed_solution: z.string().optional(),
        primary_journey: z.array(z.string()).optional(),
        success_criteria: z.array(z.string()).optional(),
        constraints: z.array(z.string()).optional(),
        assumptions: z.array(z.string()).optional(),
        open_questions: z.array(z.string()).optional(),
        in_scope: z.array(z.string()).optional(),
        non_goals: z.array(z.string()).optional(),
        deferred: z.array(z.string()).optional(),
        expected_revision: z.number().int().positive().optional(),
        expected_version: z.number().int().positive().optional(),
      }),
      annotations: PROJECT_WRITE_ANNOTATIONS,
    },
    async ({ action, ...args }) =>
      run(async () => {
        const s = store();
        switch (action) {
          case 'initialize':
            return s.initialize(requireField(args.name, 'name', action), Boolean(args.overwrite));
          case 'save_brief':
            return s.saveBrief(
              {
                ...(args.outcome === undefined ? {} : { outcome: args.outcome }),
                ...(args.target_user === undefined ? {} : { target_user: args.target_user }),
                ...(args.problem === undefined ? {} : { problem: args.problem }),
                ...(args.proposed_solution === undefined ? {} : { proposed_solution: args.proposed_solution }),
                ...(args.primary_journey === undefined ? {} : { primary_journey: args.primary_journey }),
                ...(args.success_criteria === undefined ? {} : { success_criteria: args.success_criteria }),
                ...(args.constraints === undefined ? {} : { constraints: args.constraints }),
                ...(args.assumptions === undefined ? {} : { assumptions: args.assumptions }),
                ...(args.open_questions === undefined ? {} : { open_questions: args.open_questions }),
              },
              args.expected_revision,
            );
          case 'approve_brief':
            return rejectMcpHumanApproval(action);
          case 'save_scope':
            return s.saveScope(
              requireField(args.in_scope, 'in_scope', action),
              requireField(args.non_goals, 'non_goals', action),
              args.deferred ?? [],
              args.expected_version,
            );
          case 'approve_scope':
            return rejectMcpHumanApproval(action);
        }
      }),
  );

  // --- 3. Milestones & Tasks ---

  server.registerTool(
    'guardrail_plan',
    {
      description: 'Create milestones/tasks, update task details or status, and update acceptance criteria.',
      inputSchema: z.object({
        action: z.enum(['create_milestone', 'create_task', 'update_task', 'update_criterion']),
        title: z.string().min(1).max(160).optional(),
        outcome: z.string().min(1).optional(),
        order: z.number().int().positive().optional(),
        objective: z.string().min(1).optional(),
        why: z.string().optional(),
        milestone: z.string().optional(),
        acceptance_criteria: z.array(z.string()).min(1).optional(),
        verification_plan: z.array(z.string()).min(1).optional(),
        allowed_paths: z.array(z.string()).optional(),
        risk: z.enum(['low', 'medium', 'high']).optional(),
        dependencies: z.array(z.string()).optional(),
        task_id: z.string().min(1).optional(),
        criterion_id: z.string().min(1).optional(),
        status: z.string().optional(),
        reason: z.string().optional(),
        expected_revision: z.number().int().positive().optional(),
        idempotency_key: z.string().min(1).max(128).optional(),
      }),
      annotations: PLAN_WRITE_ANNOTATIONS,
    },
    async ({ action, idempotency_key, ...args }) =>
      run(async () => {
        const s = store();
        switch (action) {
          case 'create_milestone':
            return s.withIdempotency('create_milestone', idempotency_key, () =>
              s.createMilestone({
                title: requireField(args.title, 'title', action),
                outcome: requireField(args.outcome, 'outcome', action),
                ...(args.order === undefined ? {} : { order: args.order }),
                ...(args.status === undefined ? {} : { status: milestoneStatusSchema.parse(args.status) }),
                ...(args.dependencies === undefined ? {} : { dependencies: args.dependencies }),
              }),
            );
          case 'create_task':
            return s.withIdempotency('create_task', idempotency_key, () =>
              s.createTask({
                title: requireField(args.title, 'title', action),
                objective: requireField(args.objective, 'objective', action),
                acceptanceCriteria: requireField(args.acceptance_criteria, 'acceptance_criteria', action),
                verificationPlan: requireField(args.verification_plan, 'verification_plan', action),
                ...(args.why === undefined ? {} : { why: args.why }),
                ...(args.milestone === undefined ? {} : { milestone: args.milestone }),
                ...(args.allowed_paths === undefined ? {} : { allowedPaths: args.allowed_paths }),
                ...(args.risk === undefined ? {} : { risk: args.risk }),
                ...(args.dependencies === undefined ? {} : { dependencies: args.dependencies }),
              }),
            );
          case 'update_task': {
            const taskId = requireField(args.task_id, 'task_id', action);
            const parsedStatus = args.status === undefined ? undefined : taskStatusSchema.parse(args.status);
            return s.storage.withWriteLock(async () => {
              const hasFieldPatch =
                args.title !== undefined ||
                args.objective !== undefined ||
                args.why !== undefined ||
                args.milestone !== undefined ||
                args.allowed_paths !== undefined ||
                args.verification_plan !== undefined ||
                args.risk !== undefined ||
                args.dependencies !== undefined;

              let current = await s.getTask(taskId);
              let nextExpected = args.expected_revision;

              if (hasFieldPatch) {
                current = await s.updateTask(
                  taskId,
                  {
                    ...(args.title === undefined ? {} : { title: args.title }),
                    ...(args.objective === undefined ? {} : { objective: args.objective }),
                    ...(args.why === undefined ? {} : { why: args.why }),
                    ...(args.milestone === undefined ? {} : { milestone: args.milestone }),
                    ...(args.allowed_paths === undefined ? {} : { allowedPaths: args.allowed_paths }),
                    ...(args.verification_plan === undefined ? {} : { verificationPlan: args.verification_plan }),
                    ...(args.risk === undefined ? {} : { risk: args.risk }),
                    ...(args.dependencies === undefined ? {} : { dependencies: args.dependencies }),
                  },
                  nextExpected,
                );
                nextExpected = current.revision;
              }

              if (parsedStatus !== undefined) {
                current = await s.updateTaskStatus(taskId, parsedStatus, {
                  ...(args.reason === undefined ? {} : { reason: args.reason }),
                  ...(nextExpected === undefined ? {} : { expectedRevision: nextExpected }),
                });
              }

              return current;
            });
          }
          case 'update_criterion':
            return s.updateAcceptanceCriterion(
              requireField(args.task_id, 'task_id', action),
              requireField(args.criterion_id, 'criterion_id', action),
              criterionStatusSchema.parse(requireField(args.status, 'status', action)),
              args.expected_revision,
            );
        }
      }),
  );

  // --- 4. Scope guard & Decisions ---

  server.registerTool(
    'guardrail_scope_guard',
    {
      description:
        'Check alignment, propose scope changes, reject/defer proposals, or append decisions. Approval of scope changes is CLI-only and requires interactive human confirmation.',
      inputSchema: z.object({
        action: z.enum(['check_alignment', 'propose_change', 'decide_change', 'record_decision']),
        request_summary: z.string().min(1).optional(),
        status: alignmentStatusSchema.optional(),
        rationale: z.string().min(1).optional(),
        impact: z.string().optional(),
        proposed_delta: z.array(z.string()).optional(),
        title: z.string().min(1).max(160).optional(),
        reason: z.string().min(1).optional(),
        proposal_id: z.string().min(1).optional(),
        decision: decisionSchema.optional(),
        user_confirmed: z.boolean().optional(),
        note: z.string().optional(),
        expected_revision: z.number().int().positive().optional(),
        context: z.string().min(1).optional(),
        alternatives: z.array(z.string()).optional(),
        consequences: z.array(z.string()).optional(),
        author: z.string().optional(),
        supersedes_id: z.string().optional(),
        idempotency_key: z.string().min(1).max(128).optional(),
      }),
      annotations: SCOPE_WRITE_ANNOTATIONS,
    },
    async ({ action, idempotency_key, ...args }) =>
      run(async () => {
        const s = store();
        switch (action) {
          case 'check_alignment':
            return s.withIdempotency('record_alignment_check', idempotency_key, () =>
              s.recordAlignmentCheck({
                requestSummary: requireField(args.request_summary, 'request_summary', action),
                status: requireField(args.status, 'status', action),
                rationale: requireField(args.rationale, 'rationale', action),
                ...(args.impact === undefined ? {} : { impact: args.impact }),
                ...(args.proposed_delta === undefined ? {} : { proposedDelta: args.proposed_delta }),
              }),
            );
          case 'propose_change':
            return s.withIdempotency('propose_scope_change', idempotency_key, () =>
              s.proposeScopeChange(
                requireField(args.title, 'title', action),
                requireField(args.reason, 'reason', action),
                args.impact,
                args.proposed_delta,
              ),
            );
          case 'decide_change': {
            const decision = requireField(args.decision, 'decision', action);
            if (decision === 'approved') return rejectMcpHumanApproval(action);
            return s.decideScopeChange(
              requireField(args.proposal_id, 'proposal_id', action),
              decision,
              false,
              args.note,
              args.expected_revision,
            );
          }
          case 'record_decision':
            return s.withIdempotency('record_decision', idempotency_key, () =>
              s.recordDecision({
                title: requireField(args.title, 'title', action),
                context: requireField(args.context, 'context', action),
                rationale: requireField(args.rationale, 'rationale', action),
                ...(args.alternatives === undefined ? {} : { alternatives: args.alternatives }),
                ...(args.consequences === undefined ? {} : { consequences: args.consequences }),
                ...(args.author === undefined ? {} : { author: args.author }),
                ...(args.supersedes_id === undefined ? {} : { supersedesId: args.supersedes_id }),
              }),
            );
        }
      }),
  );

  // --- 5. Verification Gate ---

  server.registerTool(
    'guardrail_verify',
    {
      description:
        'Record verification evidence with provenance (agent_reported, host_observed with exit_code, human_confirmed) or complete a task.',
      inputSchema: z.object({
        action: z.enum(['record_verification', 'complete_task']),
        task_id: z.string().min(1),
        method: z.string().min(1).optional(),
        result: verificationResultSchema.optional(),
        evidence: z.string().min(1).optional(),
        provenance: verificationProvenanceSchema.optional(),
        command: z.string().min(1).optional(),
        exit_code: z.number().int().optional(),
        output_excerpt: z.string().min(1).max(4000).optional(),
        expected_revision: z.number().int().positive().optional(),
        require_trusted: z.boolean().optional(),
        idempotency_key: z.string().min(1).max(128).optional(),
      }),
      annotations: VERIFY_WRITE_ANNOTATIONS,
    },
    async ({ action, task_id, idempotency_key, ...args }) =>
      run(async () => {
        const s = store();
        switch (action) {
          case 'record_verification':
            return s.withIdempotency('record_verification', idempotency_key, () =>
              s.recordVerification(
                task_id,
                requireField(args.method, 'method', action),
                requireField(args.result, 'result', action),
                requireField(args.evidence, 'evidence', action),
                {
                  ...(args.provenance === undefined ? {} : { provenance: args.provenance }),
                  ...(args.command === undefined ? {} : { command: args.command }),
                  ...(args.exit_code === undefined ? {} : { exitCode: args.exit_code }),
                  ...(args.output_excerpt === undefined ? {} : { outputExcerpt: args.output_excerpt }),
                },
              ),
            );
          case 'complete_task': {
            const completed = await s.completeTask(task_id, args.expected_revision, {
              ...(args.require_trusted === undefined ? {} : { requireTrusted: args.require_trusted }),
            });
            const verificationSummary = await s.summarizeVerifications(task_id);
            return { ...completed, verification_summary: verificationSummary };
          }
        }
      }),
  );

  // --- 6. Session Handoff ---

  server.registerTool(
    'guardrail_handoff',
    {
      description: 'Save a concise cross-agent handoff so another AI agent or future session can resume seamlessly.',
      inputSchema: z.object({
        summary: z.string().min(1),
        next_action: z.string().min(1),
        completed: z.array(z.string()).optional(),
        blockers: z.array(z.string()).optional(),
        files_changed: z.array(z.string()).optional(),
        checks: z.array(z.string()).optional(),
        idempotency_key: z.string().min(1).max(128).optional(),
      }),
      annotations: HANDOFF_WRITE_ANNOTATIONS,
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
    'guardrail://project/compass',
    {
      title: 'AgentGuardrail Project Compass',
      description: 'Approved goal, target user, scope summary, active task, and next action.',
      mimeType: 'application/json',
    },
    async (uri) => jsonResource(uri, await store().compass(true)),
  );

  server.registerResource(
    'project-scope',
    'guardrail://project/scope',
    {
      title: 'AgentGuardrail Scope Boundary',
      description: 'Current MVP inclusions, non-goals, deferred items, and pending proposals.',
      mimeType: 'application/json',
    },
    async (uri) => jsonResource(uri, await store().getScopeWithProposals()),
  );

  server.registerResource(
    'next-action',
    'guardrail://project/next-action',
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
    new ResourceTemplate('guardrail://tasks/{task_id}', {
      list: async () => {
        const tasks = await store()
          .listTasks()
          .catch(() => []);
        return {
          resources: tasks.map((task) => ({
            uri: `guardrail://tasks/${task.id}`,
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
              '1. Check guardrail_read (target="compass"); if uninitialized, confirm with the user and call guardrail_project (action="initialize").',
              '2. Ask one concise plain-language question at a time (outcome, target user, problem, primary journey, constraints).',
              '3. Save drafts via guardrail_project (action="save_brief" / "save_scope"), and ask for explicit approval before calling action="approve_brief" or "approve_scope".',
              '4. Create the first milestone and small set of initial tasks via guardrail_plan (action="create_milestone" / "create_task"), and finish with guardrail_read (target="next_action").',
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
              '1. Call guardrail_read with target="compass" and target="next_action".',
              '2. Compare any new request against the approved brief and scope.',
              '3. Call guardrail_scope_guard (action="check_alignment"). If status is scope_change, explain the impact and ask the human for approval via action="decide_change" instead of expanding scope silently.',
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
              '2. Record verification via guardrail_verify (action="record_verification") and update criteria via guardrail_plan (action="update_criterion").',
              '3. Call guardrail_verify (action="complete_task"), then save a concise handoff via guardrail_handoff with exactly one next_action.',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'anti-slop-review',
    {
      title: 'Anti-Slop Quality Filter',
      description:
        'Review comments, docs, and UI changes to strip generic AI slop while keeping real engineering details.',
    },
    () => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: [
              'Run an Anti-Slop quality pass on the current diff or deliverable:',
              '1. Code comments: remove decorative separators, obvious narration, empty labels, and vague TODOs without changing executable code or stripping architectural/API/security docstrings.',
              '2. Copy & docs: replace generic AI buzzwords with concrete facts; never invent numbers, benchmarks, or verification claims.',
              '3. UI & accessibility (if applicable): verify visual intent, focus states, keyboard navigation, and readable contrast.',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  return server;
}

if (process.env.AGENT_GUARDRAIL_MCP_NO_AUTOSTART !== '1') {
  void serveStdio(createServer);
  console.error('AgentGuardrail MCP server started on stdio. Logs are sent to stderr.');
}
