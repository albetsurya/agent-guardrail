import type {
  AlignmentCheck,
  Brief,
  Criterion,
  DecisionView,
  DoctorReport,
  Handoff,
  Milestone,
  NextActionRecommendation,
  Project,
  Scope,
  ScopeProposal,
  Task,
  Verification,
  VerificationSummary,
} from './models.js';
import { AlignmentService, type RecordAlignmentCheckInput } from './services/alignment-service.js';
import { type AuditOptions, type AuditReport, AuditService } from './services/audit-service.js';
import { DecisionService, type GetDecisionsOptions, type RecordDecisionInput } from './services/decision-service.js';
import { InventoryService, type ProjectInventory } from './services/inventory-service.js';
import {
  type CreateMilestoneInput,
  type CreateTaskInput,
  PlanningService,
  type UpdateTaskInput,
} from './services/planning-service.js';
import { type BriefEditableFields, ProjectService } from './services/project-service.js';
import { type CreateHandoffInput, SessionService } from './services/session-service.js';
import { type RecordVerificationOptions, VerificationService } from './services/verification-service.js';
import { resolveProjectRoot, StorageEngine, type StorageOptions } from './storage.js';

export class ProjectStore {
  readonly storage: StorageEngine;
  readonly projects: ProjectService;
  readonly planning: PlanningService;
  readonly alignment: AlignmentService;
  readonly decisions: DecisionService;
  readonly verification: VerificationService;
  readonly sessions: SessionService;
  readonly inventoryService: InventoryService;
  readonly auditService: AuditService;

  constructor(projectRoot = resolveProjectRoot(), options?: StorageOptions) {
    this.storage = new StorageEngine(projectRoot, options);
    this.projects = new ProjectService(this.storage);
    this.verification = new VerificationService(this.storage);
    this.planning = new PlanningService(this.storage, this.verification);
    this.alignment = new AlignmentService(this.storage);
    this.decisions = new DecisionService(this.storage);
    this.sessions = new SessionService(this.storage);
    this.inventoryService = new InventoryService(this.storage);
    this.auditService = new AuditService(this.storage);
  }

  get projectRoot(): string {
    return this.storage.projectRoot;
  }

  get stateRoot(): string {
    return this.storage.stateRoot;
  }

  initialize(name: string, overwrite = false): Promise<Project> {
    return this.projects.initialize(name, overwrite);
  }

  project(): Promise<Project> {
    return this.projects.project();
  }

  brief(): Promise<Brief> {
    return this.projects.brief();
  }

  scope(): Promise<Scope> {
    return this.projects.scope();
  }

  saveBrief(fields: BriefEditableFields, expectedRevision?: number): Promise<Brief> {
    return this.projects.saveBrief(fields, expectedRevision);
  }

  approveBrief(userConfirmed: boolean, expectedRevision?: number): Promise<Brief> {
    return this.projects.approveBrief(userConfirmed, expectedRevision);
  }

  saveScope(inScope: string[], nonGoals: string[], deferred: string[] = [], expectedVersion?: number): Promise<Scope> {
    return this.projects.saveScope(inScope, nonGoals, deferred, expectedVersion);
  }

  approveScope(userConfirmed: boolean, expectedVersion?: number): Promise<Scope> {
    return this.projects.approveScope(userConfirmed, expectedVersion);
  }

  createMilestone(input: CreateMilestoneInput): Promise<Milestone> {
    return this.planning.createMilestone(input);
  }

  getMilestone(milestoneId: string): Promise<Milestone> {
    return this.planning.getMilestone(milestoneId);
  }

  listMilestones(status?: Milestone['status']): Promise<Milestone[]> {
    return this.planning.listMilestones(status);
  }

  updateMilestoneStatus(
    milestoneId: string,
    status: Milestone['status'],
    expectedRevision?: number,
  ): Promise<Milestone> {
    return this.planning.updateMilestoneStatus(milestoneId, status, expectedRevision);
  }

  createTask(input: CreateTaskInput): Promise<Task> {
    return this.planning.createTask(input);
  }

  getTask(taskId: string): Promise<Task> {
    return this.planning.getTask(taskId);
  }

  listTasks(status?: Task['status'], milestone?: string): Promise<Task[]> {
    return this.planning.listTasks(status, milestone);
  }

  updateTask(taskId: string, patch: UpdateTaskInput, expectedRevision?: number): Promise<Task> {
    return this.planning.updateTask(taskId, patch, expectedRevision);
  }

  updateTaskStatus(
    taskId: string,
    status: Task['status'],
    options?: { reason?: string; expectedRevision?: number },
  ): Promise<Task> {
    return this.planning.updateTaskStatus(taskId, status, options);
  }

  updateAcceptanceCriterion(
    taskId: string,
    criterionId: string,
    status: Criterion['status'],
    expectedRevision?: number,
  ): Promise<Task> {
    return this.verification.updateAcceptanceCriterion(taskId, criterionId, status, expectedRevision);
  }

  recordVerification(
    taskId: string,
    method: string,
    result: Verification['result'],
    evidence: string,
    options?: RecordVerificationOptions,
  ): Promise<Verification> {
    return this.verification.recordVerification(taskId, method, result, evidence, options);
  }

  listVerifications(taskId?: string): Promise<Verification[]> {
    return this.verification.listVerifications(taskId);
  }

  summarizeVerifications(taskId: string): Promise<VerificationSummary> {
    return this.verification.summarizeVerifications(taskId);
  }

  completeTask(taskId: string, expectedRevision?: number, options?: { requireTrusted?: boolean }): Promise<Task> {
    return this.planning.completeTask(taskId, expectedRevision, options);
  }

  getNextAction(milestoneFilter?: string): Promise<NextActionRecommendation | null> {
    return this.planning.getNextAction(milestoneFilter);
  }

  proposeScopeChange(title: string, reason: string, impact = '', proposedDelta: string[] = []): Promise<ScopeProposal> {
    return this.alignment.proposeScopeChange(title, reason, impact, proposedDelta);
  }

  listProposals(status?: ScopeProposal['status']): Promise<ScopeProposal[]> {
    return this.alignment.listProposals(status);
  }

  decideScopeChange(
    proposalId: string,
    decision: 'approved' | 'rejected' | 'deferred',
    userConfirmed: boolean,
    note = '',
    expectedRevision?: number,
  ): Promise<ScopeProposal> {
    return this.alignment.decideScopeChange(proposalId, decision, userConfirmed, note, expectedRevision);
  }

  recordAlignmentCheck(
    input: RecordAlignmentCheckInput,
  ): Promise<{ alignment: AlignmentCheck; proposal: ScopeProposal | null }> {
    return this.alignment.recordAlignmentCheck(input);
  }

  listAlignmentChecks(): Promise<AlignmentCheck[]> {
    return this.alignment.listAlignmentChecks();
  }

  recordDecision(input: RecordDecisionInput): Promise<DecisionView> {
    return this.decisions.recordDecision(input);
  }

  getDecisions(options?: GetDecisionsOptions): Promise<DecisionView[]> {
    return this.decisions.getDecisions(options);
  }

  createHandoff(input: CreateHandoffInput): Promise<Handoff> {
    return this.sessions.createHandoff(input);
  }

  getHandoff(sessionId: string): Promise<Handoff> {
    return this.sessions.getHandoff(sessionId);
  }

  listHandoffs(limit?: number): Promise<Handoff[]> {
    return this.sessions.listHandoffs(limit);
  }

  latestHandoff(): Promise<Handoff | null> {
    return this.sessions.latestHandoff();
  }

  withIdempotency<T>(scope: string, key: string | undefined, operation: () => Promise<T>): Promise<T> {
    return this.storage.withIdempotency(scope, key, operation);
  }

  async getTaskContext(taskId: string): Promise<{
    task: Task;
    milestone: Milestone | null;
    verifications: Verification[];
    verification_summary: VerificationSummary;
    related_decisions: DecisionView[];
  }> {
    const task = await this.getTask(taskId);
    const [milestone, verifications, verificationSummary, relatedDecisions] = await Promise.all([
      task.milestone.startsWith('MIL-') ? this.getMilestone(task.milestone).catch(() => null) : Promise.resolve(null),
      this.listVerifications(task.id),
      this.summarizeVerifications(task.id),
      this.getDecisions({ includeSuperseded: false, limit: 10 }),
    ]);
    return {
      task,
      milestone,
      verifications,
      verification_summary: verificationSummary,
      related_decisions: relatedDecisions,
    };
  }

  async getScopeWithProposals(): Promise<Scope & { pending_proposals: ScopeProposal[] }> {
    const [scope, pendingProposals] = await Promise.all([this.scope(), this.listProposals('pending_approval')]);
    return { ...scope, pending_proposals: pendingProposals };
  }

  async compass(includeDetails = false): Promise<Record<string, unknown>> {
    const [project, brief, scope, milestones, tasks, proposals, activeDecisions, nextAction] = await Promise.all([
      this.project(),
      this.brief(),
      this.scope(),
      this.listMilestones(),
      this.listTasks(),
      this.listProposals(),
      this.getDecisions({ includeSuperseded: false }),
      this.getNextAction(),
    ]);

    const currentMilestone =
      milestones.find((item) => item.status === 'active') ??
      milestones.find((item) => item.status === 'planned') ??
      null;
    const activeTask = tasks.find((task) => task.status === 'in_progress') ?? null;
    const pendingProposals = proposals.filter((proposal) => proposal.status === 'pending_approval');

    return {
      project,
      brief,
      scope,
      current_milestone: currentMilestone,
      active_task: activeTask,
      next_action: nextAction,
      task_counts: Object.fromEntries(
        ['backlog', 'ready', 'in_progress', 'review', 'blocked', 'done', 'cancelled'].map((status) => [
          status,
          tasks.filter((task) => task.status === status).length,
        ]),
      ),
      pending_scope_proposals: pendingProposals.length,
      active_decisions_count: activeDecisions.length,
      ...(includeDetails
        ? {
            milestones,
            pending_proposals: pendingProposals,
            recent_decisions: activeDecisions.slice(0, 5),
          }
        : {}),
    };
  }

  doctor(): Promise<DoctorReport> {
    return this.projects.doctor();
  }

  inventory(): Promise<ProjectInventory> {
    return this.inventoryService.scan();
  }

  audit(options?: AuditOptions): Promise<AuditReport> {
    return this.auditService.scan(options);
  }
}
