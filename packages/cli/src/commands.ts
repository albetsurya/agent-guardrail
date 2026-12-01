import { readFileSync } from 'node:fs';
import type { Writable } from 'node:stream';
import {
  type Criterion,
  GuardrailError,
  type Milestone,
  ProjectStore,
  resolveProjectRoot,
  type Task,
  ValidationError,
  type Verification,
} from '@agent-guardrail/core';
import { Command, CommanderError } from 'commander';
import { type InteractiveStreams, requireHumanConfirmation, runInteractiveKickoff } from './interactive.js';
import {
  exitCodeForDoctor,
  exitCodeForError,
  formatAlignmentResult,
  formatAuditReport,
  formatBrief,
  formatCompass,
  formatDecisions,
  formatDoctor,
  formatHandoff,
  formatInventory,
  formatMarkdownExport,
  formatMilestones,
  formatNextAction,
  formatProject,
  formatScope,
  formatTaskDetail,
  formatTasks,
} from './output.js';
import {
  buildMcpConfig,
  formatSetupResult,
  formatSkillInstallResult,
  formatSkillList,
  formatSkillRemoveResult,
  installCliSkills,
  listCliSkills,
  removeCliSkills,
  runProjectSetup,
} from './skills.js';

const cliPackage = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

export interface CliContext {
  projectRoot?: string;
  homeDir?: string;
  stdout?: Writable;
  stderr?: Writable;
  streams?: InteractiveStreams;
}

function defaultProjectName(projectRoot: string): string {
  return projectRoot.split(/[\\/]/).filter(Boolean).at(-1) || 'New Project';
}

function parseIntegerOption(value: string, label: string): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new ValidationError(`${label} must be a positive integer.`);
  }
  return parsed;
}

export async function runCli(argv: string[], ctx: CliContext = {}): Promise<number> {
  const root = resolveProjectRoot(ctx.projectRoot);
  const out = ctx.stdout ?? process.stdout;
  const err = ctx.stderr ?? process.stderr;
  const store = () => new ProjectStore(root);

  let exitCode = 0;

  const writeOut = (text: string) => {
    out.write(text.endsWith('\n') ? text : `${text}\n`);
  };

  const writeErr = (text: string) => {
    err.write(text.endsWith('\n') ? text : `${text}\n`);
  };

  const handle = async <T>(
    operation: () => Promise<T>,
    options: { json?: boolean; format?: (value: T) => string; getExitCode?: (value: T) => number },
  ) => {
    try {
      const value = await operation();
      if (options.json) {
        writeOut(JSON.stringify(value, null, 2));
      } else if (options.format) {
        writeOut(options.format(value));
      } else {
        writeOut(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
      }
      if (options.getExitCode) {
        exitCode = options.getExitCode(value);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      if (options.json) {
        const code = error instanceof GuardrailError ? error.code : 'INTERNAL_ERROR';
        writeOut(JSON.stringify({ ok: false, code, error: message }, null, 2));
      } else {
        writeErr(`Error: ${message}`);
      }
      exitCode = exitCodeForError(error);
    }
  };

  const program = new Command();
  program
    .name('agent-guard')
    .description('Universal AI Coding Guardrails — Keep your AI build on course.')
    .version(cliPackage.version)
    .exitOverride()
    .configureOutput({
      writeOut: (str) => out.write(str),
      writeErr: (str) => err.write(str),
    });

  program
    .command('init')
    .description('Initialize AgentGuardrail in the current project')
    .option('-n, --name <name>', 'Project name')
    .option('-i, --interactive', 'Run guided beginner-friendly discovery')
    .option('--overwrite', 'Overwrite existing state (destructive)')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      const fallbackName = options.name || defaultProjectName(root);
      if (options.interactive) {
        await handle(() => runInteractiveKickoff(store(), fallbackName, Boolean(options.overwrite), ctx.streams), {
          json: options.json,
          format: (res) => `${formatProject(res.project)}\n\n${formatBrief(res.brief)}\n\n${formatScope(res.scope)}`,
        });
        return;
      }
      await handle(() => store().initialize(fallbackName, Boolean(options.overwrite)), {
        json: options.json,
        format: formatProject,
      });
    });

  program
    .command('doctor')
    .description('Validate local AgentGuardrail state')
    .option('--verbose', 'Show extra details')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(() => store().doctor(), {
        json: options.json,
        format: (report) => formatDoctor(report, Boolean(options.verbose)),
        getExitCode: exitCodeForDoctor,
      });
    });

  program
    .command('repair')
    .description('Inspect corrupt or missing state without mutating canonical files')
    .option('--check', 'Run read-only diagnostics (default)')
    .option('--verbose', 'Show extra details')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(() => store().doctor(), {
        json: options.json,
        format: (report) => formatDoctor(report, Boolean(options.verbose)),
        getExitCode: exitCodeForDoctor,
      });
    });

  program
    .command('status')
    .description('Show project direction, task counts and next action')
    .option('--verbose', 'Show extra details')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(() => store().compass(Boolean(options.verbose)), {
        json: options.json,
        format: (compass) => formatCompass(compass, Boolean(options.verbose)),
      });
    });

  program
    .command('inventory')
    .description('Scan project manifests, stacks, directories, and entry points (read-only)')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(() => store().inventory(), {
        json: options.json,
        format: formatInventory,
      });
    });

  program
    .command('audit')
    .description('Run deterministic offline Anti-Slop static scan on code comments and copy')
    .option('--path <dir>', 'Relative subdirectory or file to scan')
    .option('--include-tests', 'Include test directories and test files')
    .option('--max-files <n>', 'Maximum number of files to scan')
    .option('--fail-on-findings', 'Exit with code 1 if any findings are detected')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        () =>
          store().audit({
            ...(options.path === undefined ? {} : { targetPath: String(options.path) }),
            includeTests: Boolean(options.includeTests),
            ...(options.maxFiles === undefined ? {} : { maxFiles: parseIntegerOption(options.maxFiles, 'max-files') }),
          }),
        {
          json: options.json,
          format: formatAuditReport,
          getExitCode: (report) => (options.failOnFindings && report.findings_count > 0 ? 1 : 0),
        },
      );
    });

  const brief = program.command('brief').description('Inspect, draft, validate, and approve project brief');
  brief
    .command('show')
    .description('Show the project brief')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(() => store().brief(), { json: options.json, format: formatBrief });
    });
  brief
    .command('set')
    .description('Save draft updates to the project brief')
    .option('--outcome <text>', 'One-sentence project outcome')
    .option('--target-user <text>', 'Primary target user')
    .option('--problem <text>', 'Problem being solved')
    .option('--solution <text>', 'Proposed solution')
    .option('--journey <steps...>', 'Primary user journey steps')
    .option('--success <items...>', 'Success criteria')
    .option('--constraint <items...>', 'Constraints')
    .option('--assumption <items...>', 'Assumptions')
    .option('--question <items...>', 'Open questions')
    .option('--revision <n>', 'Expected brief revision')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        async () => {
          const expectedRevision =
            options.revision === undefined ? undefined : parseIntegerOption(options.revision, 'revision');
          return store().saveBrief(
            {
              ...(options.outcome === undefined ? {} : { outcome: options.outcome }),
              ...(options.targetUser === undefined ? {} : { target_user: options.targetUser }),
              ...(options.problem === undefined ? {} : { problem: options.problem }),
              ...(options.solution === undefined ? {} : { proposed_solution: options.solution }),
              ...(options.journey === undefined ? {} : { primary_journey: options.journey }),
              ...(options.success === undefined ? {} : { success_criteria: options.success }),
              ...(options.constraint === undefined ? {} : { constraints: options.constraint }),
              ...(options.assumption === undefined ? {} : { assumptions: options.assumption }),
              ...(options.question === undefined ? {} : { open_questions: options.question }),
            },
            expectedRevision,
          );
        },
        { json: options.json, format: formatBrief },
      );
    });
  brief
    .command('approve')
    .description('Approve the project brief after explicit human confirmation')
    .option('--confirm', 'Explicitly confirm human approval')
    .option('--revision <n>', 'Expected brief revision')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        async () => {
          await requireHumanConfirmation('Approve the current project brief?', Boolean(options.confirm), ctx.streams);
          const expectedRevision =
            options.revision === undefined ? undefined : parseIntegerOption(options.revision, 'revision');
          return store().approveBrief(true, expectedRevision);
        },
        { json: options.json, format: formatBrief },
      );
    });
  brief
    .command('validate')
    .description('Validate that the project brief has all required fields and approval')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        async () => {
          const current = await store().brief();
          const missing: string[] = [];
          if (!current.outcome.trim()) missing.push('outcome');
          if (!current.target_user.trim()) missing.push('target_user');
          if (!current.problem.trim()) missing.push('problem');
          if (missing.length > 0) {
            throw new ValidationError(`Brief is missing required fields: ${missing.join(', ')}`);
          }
          return { ok: true, status: current.status, revision: current.revision, missing };
        },
        {
          json: options.json,
          format: (res) => `Brief valid [${res.status}] (rev ${res.revision}).`,
        },
      );
    });

  const scope = program.command('scope').description('Manage MVP boundary and scope change proposals');
  scope
    .command('show')
    .description('Show current MVP scope, non-goals, deferred items, and pending proposals')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        async () => {
          const [currentScope, pendingProposals] = await Promise.all([
            store().scope(),
            store().listProposals('pending_approval'),
          ]);
          return { scope: currentScope, pending_proposals: pendingProposals };
        },
        {
          json: options.json,
          format: (res) => formatScope(res.scope, res.pending_proposals),
        },
      );
    });
  scope
    .command('set')
    .description('Save a draft MVP scope boundary')
    .requiredOption('--in-scope <items...>', 'In-scope MVP items')
    .option('--non-goal <items...>', 'Explicit non-goals')
    .option('--deferred <items...>', 'Deferred ideas')
    .option('--version <n>', 'Expected scope version')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        async () => {
          const expectedVersion =
            options.version === undefined ? undefined : parseIntegerOption(options.version, 'version');
          return store().saveScope(options.inScope, options.nonGoal ?? [], options.deferred ?? [], expectedVersion);
        },
        { json: options.json, format: (s) => formatScope(s) },
      );
    });
  scope
    .command('propose')
    .description('Create a pending scope-change proposal')
    .requiredOption('--title <title>', 'Proposal title')
    .requiredOption('--reason <reason>', 'Why this change is requested')
    .option('--impact <impact>', 'Impact assessment')
    .option('--delta <items...>', 'Proposed scope items to add')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        () => store().proposeScopeChange(options.title, options.reason, options.impact ?? '', options.delta ?? []),
        {
          json: options.json,
          format: (p) => `Created scope proposal ${p.id} [${p.status}]: ${p.title}`,
        },
      );
    });
  scope
    .command('approve [proposalId]')
    .description('Approve draft scope or a pending scope-change proposal (requires human confirmation)')
    .option('--confirm', 'Explicitly confirm human approval')
    .option('--note <note>', 'Decision note')
    .option('--revision <n>', 'Expected revision/version')
    .option('--json', 'Output JSON')
    .action(async (proposalId: string | undefined, options) => {
      if (!proposalId) {
        await handle(
          async () => {
            await requireHumanConfirmation(
              'Approve the current draft MVP scope?',
              Boolean(options.confirm),
              ctx.streams,
            );
            const expectedVersion =
              options.revision === undefined ? undefined : parseIntegerOption(options.revision, 'revision');
            return store().approveScope(true, expectedVersion);
          },
          { json: options.json, format: (s) => formatScope(s) },
        );
        return;
      }
      await handle(
        async () => {
          await requireHumanConfirmation(
            `Approve scope proposal ${proposalId}?`,
            Boolean(options.confirm),
            ctx.streams,
          );
          const expectedRevision =
            options.revision === undefined ? undefined : parseIntegerOption(options.revision, 'revision');
          return store().decideScopeChange(proposalId, 'approved', true, options.note ?? '', expectedRevision);
        },
        {
          json: options.json,
          format: (p) => `Scope proposal ${p.id} marked ${p.status}.`,
        },
      );
    });
  scope
    .command('reject <proposalId>')
    .description('Reject a pending scope-change proposal (requires human confirmation)')
    .option('--confirm', 'Explicitly confirm human rejection')
    .option('--note <note>', 'Decision note')
    .option('--revision <n>', 'Expected proposal revision')
    .option('--json', 'Output JSON')
    .action(async (proposalId: string, options) => {
      await handle(
        async () => {
          await requireHumanConfirmation(`Reject scope proposal ${proposalId}?`, Boolean(options.confirm), ctx.streams);
          const expectedRevision =
            options.revision === undefined ? undefined : parseIntegerOption(options.revision, 'revision');
          return store().decideScopeChange(proposalId, 'rejected', true, options.note ?? '', expectedRevision);
        },
        {
          json: options.json,
          format: (p) => `Scope proposal ${p.id} marked ${p.status}.`,
        },
      );
    });

  const milestone = program.command('milestone').description('Manage ordered project milestones');
  milestone
    .command('add')
    .description('Create a milestone')
    .requiredOption('--title <title>', 'Milestone title')
    .requiredOption('--outcome <outcome>', 'Milestone outcome')
    .option('--order <n>', 'Milestone order')
    .option('--status <status>', 'Initial status (planned or active)')
    .option('--dep <ids...>', 'Dependent milestone IDs')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        () =>
          store().createMilestone({
            title: options.title,
            outcome: options.outcome,
            ...(options.order === undefined ? {} : { order: parseIntegerOption(options.order, 'order') }),
            ...(options.status === undefined ? {} : { status: options.status as Milestone['status'] }),
            ...(options.dep === undefined ? {} : { dependencies: options.dep }),
          }),
        {
          json: options.json,
          format: (m) => `Created milestone ${m.id} (#${m.order} [${m.status}]): ${m.title}`,
        },
      );
    });
  milestone
    .command('list')
    .description('List ordered milestones')
    .option('--status <status>', 'Filter by milestone status')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(() => store().listMilestones(options.status as Milestone['status'] | undefined), {
        json: options.json,
        format: formatMilestones,
      });
    });

  const task = program.command('task').description('Manage focused project tasks');
  task
    .command('add')
    .description('Create a focused task with acceptance criteria and verification plan')
    .requiredOption('--title <title>', 'Task title')
    .requiredOption('--objective <objective>', 'Task objective')
    .requiredOption('--criteria <items...>', 'Acceptance criteria')
    .requiredOption('--verify <items...>', 'Verification plan')
    .option('--why <why>', 'Why this task matters')
    .option('--milestone <milestone>', 'Milestone ID or label')
    .option('--path <paths...>', 'Allowed paths')
    .option('--risk <risk>', 'Risk level: low|medium|high')
    .option('--dep <ids...>', 'Task dependency IDs')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        () =>
          store().createTask({
            title: options.title,
            objective: options.objective,
            acceptanceCriteria: options.criteria,
            verificationPlan: options.verify,
            ...(options.why === undefined ? {} : { why: options.why }),
            ...(options.milestone === undefined ? {} : { milestone: options.milestone }),
            ...(options.path === undefined ? {} : { allowedPaths: options.path }),
            ...(options.risk === undefined ? {} : { risk: options.risk as Task['risk'] }),
            ...(options.dep === undefined ? {} : { dependencies: options.dep }),
          }),
        {
          json: options.json,
          format: (created) => formatTaskDetail(created),
        },
      );
    });
  task
    .command('list')
    .description('List tasks')
    .option('--status <status>', 'Filter by status')
    .option('--milestone <milestone>', 'Filter by milestone')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(() => store().listTasks(options.status as Task['status'] | undefined, options.milestone), {
        json: options.json,
        format: formatTasks,
      });
    });
  task
    .command('show <taskId>')
    .description('Show task details, criteria, and recorded verification evidence')
    .option('--verbose', 'Show extra details')
    .option('--json', 'Output JSON')
    .action(async (taskId: string, options) => {
      await handle(
        async () => {
          const [found, verifications] = await Promise.all([
            store().getTask(taskId),
            store().listVerifications(taskId),
          ]);
          return { task: found, verifications };
        },
        {
          json: options.json,
          format: (res) => formatTaskDetail(res.task, res.verifications, Boolean(options.verbose)),
        },
      );
    });
  task
    .command('next')
    .description('Show one recommended next action')
    .option('--milestone <milestone>', 'Filter by milestone')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        async () => {
          const next = await store().getNextAction(options.milestone);
          return next ?? { message: 'No ready task. Define the next small task.' };
        },
        {
          json: options.json,
          format: (res) =>
            'task_id' in res ? formatNextAction(res) : (res.message ?? 'No ready task. Define the next small task.'),
        },
      );
    });
  task
    .command('start <taskId>')
    .description('Move a ready or done task into progress')
    .option('--reason <reason>', 'Reason required when reopening a done task')
    .option('--revision <n>', 'Expected task revision')
    .option('--json', 'Output JSON')
    .action(async (taskId: string, options) => {
      await handle(
        () =>
          store().updateTaskStatus(taskId, 'in_progress', {
            ...(options.reason === undefined ? {} : { reason: options.reason }),
            ...(options.revision === undefined
              ? {}
              : { expectedRevision: parseIntegerOption(options.revision, 'revision') }),
          }),
        { json: options.json, format: (t) => formatTaskDetail(t) },
      );
    });
  task
    .command('review <taskId>')
    .description('Move an in-progress task to review')
    .option('--revision <n>', 'Expected task revision')
    .option('--json', 'Output JSON')
    .action(async (taskId: string, options) => {
      await handle(
        () =>
          store().updateTaskStatus(
            taskId,
            'review',
            options.revision === undefined
              ? {}
              : { expectedRevision: parseIntegerOption(options.revision, 'revision') },
          ),
        { json: options.json, format: (t) => formatTaskDetail(t) },
      );
    });
  task
    .command('criterion <taskId> <criterionId>')
    .description('Update an acceptance criterion status')
    .requiredOption('--status <status>', 'pending|satisfied|not_satisfied')
    .option('--revision <n>', 'Expected task revision')
    .option('--json', 'Output JSON')
    .action(async (taskId: string, criterionId: string, options) => {
      await handle(
        () =>
          store().updateAcceptanceCriterion(
            taskId,
            criterionId,
            options.status as Criterion['status'],
            options.revision === undefined ? undefined : parseIntegerOption(options.revision, 'revision'),
          ),
        { json: options.json, format: (t) => formatTaskDetail(t) },
      );
    });
  task
    .command('verify <taskId>')
    .description('Record verification evidence for a task')
    .requiredOption('--method <method>', 'Check, command, or human verification method')
    .requiredOption('--result <result>', 'passed|failed|not_run|human_confirmed')
    .requiredOption('--evidence <evidence>', 'Observed output or verification summary')
    .option('--provenance <provenance>', 'agent_reported|host_observed|human_confirmed')
    .option('--command <command>', 'Executed check command when applicable')
    .option('--exit-code <n>', 'Process exit code (integer, e.g. 0)')
    .option('--output <excerpt>', 'Recorded command output excerpt')
    .option('--json', 'Output JSON')
    .action(async (taskId: string, options) => {
      await handle(
        () => {
          let exitCode: number | undefined;
          if (options.exitCode !== undefined) {
            const parsed = Number.parseInt(options.exitCode, 10);
            if (!Number.isInteger(parsed)) {
              throw new ValidationError('exit-code must be an integer.');
            }
            exitCode = parsed;
          }
          return store().recordVerification(
            taskId,
            options.method,
            options.result as Verification['result'],
            options.evidence,
            {
              ...(options.provenance === undefined
                ? {}
                : { provenance: options.provenance as Verification['provenance'] }),
              ...(options.command === undefined ? {} : { command: options.command }),
              ...(exitCode === undefined ? {} : { exitCode }),
              ...(options.output === undefined ? {} : { outputExcerpt: options.output }),
            },
          );
        },
        {
          json: options.json,
          format: (v) =>
            `Recorded verification ${v.id} [${v.result} | provenance=${v.provenance}${v.exit_code !== undefined ? ` | exit=${v.exit_code}` : ''}] for ${v.task_id}: ${v.evidence}`,
        },
      );
    });
  task
    .command('complete <taskId>')
    .description('Complete a task only after verification gates pass')
    .option('--revision <n>', 'Expected task revision')
    .option('--require-trusted', 'Require host_observed or human_confirmed evidence (reject agent_reported_only)')
    .option('--json', 'Output JSON')
    .action(async (taskId: string, options) => {
      await handle(
        async () => {
          const s = store();
          const completed = await s.completeTask(
            taskId,
            options.revision === undefined ? undefined : parseIntegerOption(options.revision, 'revision'),
            { requireTrusted: Boolean(options.requireTrusted) },
          );
          const summary = await s.summarizeVerifications(taskId);
          return { ...completed, verification_summary: summary };
        },
        {
          json: options.json,
          format: (result) => {
            const base = formatTaskDetail(result);
            return result.verification_summary.trust_level === 'agent_reported_only'
              ? `${base}\n${result.verification_summary.advisory}`
              : base;
          },
        },
      );
    });

  const decision = program.command('decision').description('Record and inspect append-only project decisions');
  decision
    .command('add')
    .description('Record a new immutable decision')
    .requiredOption('--title <title>', 'Decision title')
    .requiredOption('--context <context>', 'Context behind the decision')
    .requiredOption('--rationale <rationale>', 'Why this choice was selected')
    .option('--alternative <items...>', 'Alternatives considered')
    .option('--consequence <items...>', 'Expected consequences')
    .option('--author <author>', 'Author name')
    .option('--supersedes <decisionId>', 'Existing decision ID this supersedes')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        () =>
          store().recordDecision({
            title: options.title,
            context: options.context,
            rationale: options.rationale,
            ...(options.alternative === undefined ? {} : { alternatives: options.alternative }),
            ...(options.consequence === undefined ? {} : { consequences: options.consequence }),
            ...(options.author === undefined ? {} : { author: options.author }),
            ...(options.supersedes === undefined ? {} : { supersedesId: options.supersedes }),
          }),
        { json: options.json, format: (d) => formatDecisions([d]) },
      );
    });
  decision
    .command('list')
    .description('List decisions')
    .option('--query <query>', 'Filter substring')
    .option('--limit <n>', 'Maximum decisions to return')
    .option('--active-only', 'Exclude superseded decisions')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        () =>
          store().getDecisions({
            ...(options.query === undefined ? {} : { query: options.query }),
            ...(options.limit === undefined ? {} : { limit: parseIntegerOption(options.limit, 'limit') }),
            ...(options.activeOnly ? { includeSuperseded: false } : {}),
          }),
        { json: options.json, format: formatDecisions },
      );
    });

  const alignment = program.command('alignment').description('Record request alignment checks against approved scope');
  alignment
    .command('check')
    .description('Record an alignment check and auto-propose scope changes when needed')
    .requiredOption('--summary <summary>', 'Summary of the user request')
    .requiredOption('--status <status>', 'aligned|needs_clarification|scope_change')
    .requiredOption('--rationale <rationale>', 'Why this classification applies')
    .option('--impact <impact>', 'Qualitative impact')
    .option('--delta <items...>', 'Proposed scope additions if scope_change')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        () =>
          store().recordAlignmentCheck({
            requestSummary: options.summary,
            status: options.status as 'aligned' | 'needs_clarification' | 'scope_change',
            rationale: options.rationale,
            ...(options.impact === undefined ? {} : { impact: options.impact }),
            ...(options.delta === undefined ? {} : { proposedDelta: options.delta }),
          }),
        { json: options.json, format: formatAlignmentResult },
      );
    });

  const handoff = program.command('handoff').description('Create and retrieve cross-agent session handoffs');
  handoff
    .command('create')
    .description('Create a session handoff')
    .requiredOption('--summary <summary>', 'Concise session summary')
    .requiredOption('--next-action <nextAction>', 'Single recommended next action')
    .option('--completed <items...>', 'Completed items')
    .option('--blocker <items...>', 'Open blockers')
    .option('--file <items...>', 'Files touched')
    .option('--check <items...>', 'Checks executed')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        () =>
          store().createHandoff({
            summary: options.summary,
            nextAction: options.nextAction,
            ...(options.completed === undefined ? {} : { completed: options.completed }),
            ...(options.blocker === undefined ? {} : { blockers: options.blocker }),
            ...(options.file === undefined ? {} : { filesChanged: options.file }),
            ...(options.check === undefined ? {} : { checks: options.check }),
          }),
        { json: options.json, format: formatHandoff },
      );
    });
  handoff
    .command('latest')
    .description('Show the latest session handoff')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(async () => (await store().latestHandoff()) ?? { message: 'No previous handoff exists.' }, {
        json: options.json,
        format: (res) => ('id' in res ? formatHandoff(res) : (res.message ?? 'No previous handoff exists.')),
      });
    });
  handoff
    .command('list')
    .description('List session handoffs')
    .option('--limit <n>', 'Maximum handoffs to show')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        () =>
          store().listHandoffs(options.limit === undefined ? undefined : parseIntegerOption(options.limit, 'limit')),
        {
          json: options.json,
          format: (list) =>
            list.length === 0 ? 'No session handoffs recorded yet.' : list.map(formatHandoff).join('\n\n'),
        },
      );
    });
  handoff
    .command('show <sessionId>')
    .description('Show a specific session handoff by ID')
    .option('--json', 'Output JSON')
    .action(async (sessionId: string, options) => {
      await handle(() => store().getHandoff(sessionId), { json: options.json, format: formatHandoff });
    });

  program
    .command('export')
    .description('Export current AgentGuardrail state')
    .option('--format <format>', 'Export format: markdown or json', 'markdown')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      const format = String(options.format).toLowerCase();
      if (format !== 'markdown' && format !== 'json') {
        await handle(
          async () => {
            throw new ValidationError('Unsupported export format. Use "markdown" or "json".');
          },
          { json: options.json },
        );
        return;
      }
      const asJson = Boolean(options.json) || format === 'json';
      await handle(
        async () => {
          const s = store();
          const [project, currentBrief, currentScope, milestones, tasks, decisions, latestHandoff] = await Promise.all([
            s.project(),
            s.brief(),
            s.scope(),
            s.listMilestones(),
            s.listTasks(),
            s.getDecisions(),
            s.latestHandoff(),
          ]);
          return { project, brief: currentBrief, scope: currentScope, milestones, tasks, decisions, latestHandoff };
        },
        {
          json: asJson,
          format: formatMarkdownExport,
        },
      );
    });

  const skillsCmd = program.command('skills').description('List and install bundled AgentGuardrail Agent Skills');
  skillsCmd
    .command('list')
    .description('List available core and optional Agent Skills')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(() => listCliSkills(), {
        json: options.json,
        format: formatSkillList,
      });
    });

  skillsCmd
    .command('install')
    .description('Install AgentGuardrail skills into a target project or user home directory')
    .requiredOption('--target <host>', 'Target AI host: claude-code, codex, cursor, antigravity, or opencode')
    .option('--dest <dir>', 'Target project directory (defaults to resolved project root)')
    .option('-g, --global', 'Install into the host user-home skill directory instead of this project')
    .option('--update', 'Update installed AgentGuardrail skills in place (backs up existing copies)')
    .option('--with-antislop', 'Include optional Anti-Slop quality skills')
    .option('--include-optional', 'Include all optional skills')
    .option('--skills <names>', 'Comma-separated list of specific skills to install')
    .option('--dry-run', 'Preview actions without writing files')
    .option('--no-backup', 'Skip backing up an existing skill directory before overwriting')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      const requestedSkills =
        options.skills === undefined
          ? null
          : String(options.skills)
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean);
      await handle(
        () =>
          installCliSkills({
            target: options.target,
            dest: options.dest ? resolveProjectRoot(options.dest) : root,
            global: Boolean(options.global),
            ...(ctx.homeDir === undefined ? {} : { homeDir: ctx.homeDir }),
            dryRun: Boolean(options.dryRun),
            backup: options.backup !== false,
            includeOptional: Boolean(options.includeOptional),
            withAntislop: Boolean(options.withAntislop),
            skills: requestedSkills,
          }),
        {
          json: options.json,
          format: formatSkillInstallResult,
        },
      );
    });

  skillsCmd
    .command('remove')
    .description('Remove AgentGuardrail-managed skills from a target project or user home directory')
    .requiredOption('--target <host>', 'Target AI host: claude-code, codex, cursor, antigravity, or opencode')
    .option('--dest <dir>', 'Target project directory (defaults to resolved project root)')
    .option('-g, --global', 'Remove from the host user-home skill directory')
    .option('--dry-run', 'Preview actions without removing files')
    .option('--no-backup', 'Skip backing up removed skills before deleting')
    .option('--json', 'Output JSON')
    .action(async (options) => {
      await handle(
        () =>
          removeCliSkills({
            target: options.target,
            dest: options.dest ? resolveProjectRoot(options.dest) : root,
            global: Boolean(options.global),
            ...(ctx.homeDir === undefined ? {} : { homeDir: ctx.homeDir }),
            dryRun: Boolean(options.dryRun),
            backup: options.backup !== false,
          }),
        {
          json: options.json,
          format: formatSkillRemoveResult,
        },
      );
    });

  program
    .command('setup')
    .description('Detect AI hosts, install or update skills, and safely merge MCP config in one command')
    .option('--target <hosts>', 'Comma-separated AI hosts (defaults to auto-detected hosts)')
    .option('-g, --global', 'Install skills globally into user home directories (skips project MCP writes)')
    .option('--update', 'Update existing AgentGuardrail skills in place with backup')
    .option('-y, --yes', 'Skip interactive prompts and use detected defaults')
    .option('--with-antislop', 'Include optional Anti-Slop quality skills')
    .option('--include-optional', 'Include all optional skills')
    .option('--write-mcp', 'Write or merge host MCP configuration (default: true in project scope)')
    .option('--no-write-mcp', 'Skip writing MCP configuration')
    .option('--with-hooks', 'Install lifecycle hooks (Antigravity and Claude Code)')
    .option('--strict-hooks', 'Configure installed hooks to block edits outside task allowed_paths')
    .option('--local <serverPath>', 'Use node <serverPath> instead of npx @agent-guardrail/mcp-server')
    .option('--dry-run', 'Preview setup actions without writing files')
    .option('--no-backup', 'Skip backing up existing skills or MCP configs before modifying')
    .option('--json', 'Output JSON')
    .action(async (options, cmd) => {
      const targets =
        options.target === undefined
          ? null
          : String(options.target)
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean);
      const writeMcpExplicit = cmd.getOptionValueSource('writeMcp') === 'cli';
      await handle(
        () =>
          runProjectSetup({
            projectRoot: root,
            targets,
            global: Boolean(options.global),
            ...(ctx.homeDir === undefined ? {} : { homeDir: ctx.homeDir }),
            yes: Boolean(options.yes),
            ...(options.withAntislop === undefined ? {} : { withAntislop: Boolean(options.withAntislop) }),
            ...(options.includeOptional === undefined ? {} : { includeOptional: Boolean(options.includeOptional) }),
            ...(writeMcpExplicit ? { writeMcp: Boolean(options.writeMcp) } : {}),
            withHooks: Boolean(options.withHooks),
            strictHooks: Boolean(options.strictHooks),
            ...(options.local === undefined ? {} : { localServerPath: options.local }),
            dryRun: Boolean(options.dryRun),
            backup: options.backup !== false,
            ...(ctx.streams === undefined ? {} : { streams: ctx.streams }),
          }),
        {
          json: options.json,
          format: formatSetupResult,
        },
      );
    });

  program
    .command('mcp-config')
    .description('Print ready-to-use MCP configuration for a supported AI host')
    .requiredOption('--target <host>', 'Target AI host: claude-code, codex, cursor, antigravity, or opencode')
    .option('--local <serverPath>', 'Use node <serverPath> instead of npx @agent-guardrail/mcp-server')
    .option('--json', 'Output JSON metadata alongside the generated configuration')
    .action(async (options) => {
      await handle(
        async () =>
          buildMcpConfig({
            target: options.target,
            projectRoot: root,
            ...(options.local === undefined ? {} : { localServerPath: options.local }),
          }),
        {
          json: options.json,
          format: (res) => `# Target file: ${res.configPathHint}\n${res.content}`,
        },
      );
    });

  try {
    await program.parseAsync(argv);
  } catch (error) {
    if (error instanceof CommanderError) {
      if (error.code === 'commander.helpDisplayed' || error.code === 'commander.version') {
        return 0;
      }
      return 2;
    }
    writeErr(`Error: ${error instanceof Error ? error.message : 'Unknown error'}`);
    return exitCodeForError(error);
  }

  return exitCode;
}
