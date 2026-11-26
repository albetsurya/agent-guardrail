import { GuardrailError, RevisionConflictError, ValidationError } from '../errors.js';
import { validateDependencies } from '../graph.js';
import {
  type Milestone,
  MilestoneSchema,
  type NextActionRecommendation,
  type Task,
  TaskSchema,
  utcNow,
} from '../models.js';
import type { StorageEngine } from '../storage.js';
import type { VerificationService } from './verification-service.js';

const MILESTONE_TRANSITIONS: Record<Milestone['status'], Milestone['status'][]> = {
  planned: ['active', 'cancelled'],
  active: ['completed', 'planned', 'cancelled'],
  completed: ['active'],
  cancelled: ['planned'],
};

const TASK_TRANSITIONS: Record<Task['status'], Task['status'][]> = {
  backlog: ['ready', 'cancelled'],
  ready: ['in_progress', 'blocked', 'cancelled'],
  in_progress: ['review', 'blocked', 'ready', 'cancelled'],
  review: ['in_progress', 'done', 'blocked'],
  blocked: ['ready', 'in_progress', 'cancelled'],
  done: ['in_progress'],
  cancelled: ['backlog'],
};

export interface CreateMilestoneInput {
  title: string;
  outcome: string;
  order?: number;
  status?: Milestone['status'];
  dependencies?: string[];
}

export interface CreateTaskInput {
  title: string;
  objective: string;
  why?: string;
  milestone?: string;
  acceptanceCriteria: string[];
  verificationPlan: string[];
  allowedPaths?: string[];
  risk?: 'low' | 'medium' | 'high';
  dependencies?: string[];
}

export interface UpdateTaskInput {
  title?: string;
  objective?: string;
  why?: string;
  milestone?: string;
  allowedPaths?: string[];
  verificationPlan?: string[];
  risk?: Task['risk'];
  dependencies?: string[];
}

export class PlanningService {
  constructor(
    private readonly storage: StorageEngine,
    private readonly verificationService: VerificationService,
  ) {}

  async createMilestone(input: CreateMilestoneInput): Promise<Milestone> {
    return this.storage.withWriteLock(async () => {
      const existing = await this.storage.listCollection('milestones', MilestoneSchema);
      const maxOrder = existing.reduce((max, item) => Math.max(max, item.order), 0);
      const candidate = MilestoneSchema.parse({
        title: input.title,
        outcome: input.outcome,
        order: input.order ?? maxOrder + 1,
        status: input.status ?? 'planned',
        dependencies: input.dependencies ?? [],
      });

      const graph = new Map(existing.map((item) => [item.id, item.dependencies]));
      const validatedDeps = validateDependencies('Milestone', candidate.id, candidate.dependencies, graph);
      const milestone = MilestoneSchema.parse({ ...candidate, dependencies: validatedDeps });
      await this.storage.writeJson(this.storage.collectionPath('milestones', milestone.id), milestone);
      return milestone;
    });
  }

  async getMilestone(milestoneId: string): Promise<Milestone> {
    return this.storage.readJson(this.storage.collectionPath('milestones', milestoneId), MilestoneSchema);
  }

  async listMilestones(status?: Milestone['status']): Promise<Milestone[]> {
    const milestones = await this.storage.listCollection('milestones', MilestoneSchema);
    const filtered = status ? milestones.filter((item) => item.status === status) : milestones;
    return filtered.sort((a, b) => a.order - b.order || a.created_at.localeCompare(b.created_at));
  }

  async updateMilestoneStatus(
    milestoneId: string,
    status: Milestone['status'],
    expectedRevision?: number,
  ): Promise<Milestone> {
    return this.storage.withWriteLock(async () => {
      const milestone = await this.getMilestone(milestoneId);
      if (expectedRevision !== undefined && milestone.revision !== expectedRevision) {
        throw new RevisionConflictError(`milestone ${milestoneId}`, expectedRevision, milestone.revision);
      }
      if (!MILESTONE_TRANSITIONS[milestone.status].includes(status)) {
        throw new GuardrailError(`Invalid milestone transition: ${milestone.status} -> ${status}`, 'INVALID_STATE');
      }
      const updated = MilestoneSchema.parse({
        ...milestone,
        status,
        updated_at: utcNow(),
        revision: milestone.revision + 1,
      });
      await this.storage.writeJson(this.storage.collectionPath('milestones', milestoneId), updated);
      return updated;
    });
  }

  private async validateMilestoneRef(milestoneRef: string): Promise<void> {
    if (milestoneRef.startsWith('MIL-')) {
      await this.getMilestone(milestoneRef);
    }
  }

  async createTask(input: CreateTaskInput): Promise<Task> {
    if (input.acceptanceCriteria.length === 0) {
      throw new ValidationError('Every task needs at least one acceptance criterion.');
    }
    if (input.verificationPlan.length === 0) {
      throw new ValidationError('Every task needs a verification plan.');
    }

    return this.storage.withWriteLock(async () => {
      const milestoneRef = input.milestone ?? 'MVP';
      await this.validateMilestoneRef(milestoneRef);

      const existing = await this.storage.listCollection('tasks', TaskSchema);
      const candidate = TaskSchema.parse({
        title: input.title,
        objective: input.objective,
        why: input.why ?? '',
        milestone: milestoneRef,
        acceptance_criteria: input.acceptanceCriteria.map((description) => ({ description })),
        verification_plan: input.verificationPlan,
        allowed_paths: input.allowedPaths ?? [],
        risk: input.risk ?? 'low',
        dependencies: input.dependencies ?? [],
      });

      const graph = new Map(existing.map((task) => [task.id, task.dependencies]));
      const validatedDeps = validateDependencies('Task', candidate.id, candidate.dependencies, graph);
      const task = TaskSchema.parse({ ...candidate, dependencies: validatedDeps });
      await this.storage.writeJson(this.storage.collectionPath('tasks', task.id), task);
      return task;
    });
  }

  async getTask(taskId: string): Promise<Task> {
    return this.storage.readJson(this.storage.collectionPath('tasks', taskId), TaskSchema);
  }

  async listTasks(status?: Task['status'], milestone?: string): Promise<Task[]> {
    const tasks = await this.storage.listCollection('tasks', TaskSchema);
    return tasks.filter((task) => {
      if (status && task.status !== status) return false;
      if (milestone && task.milestone !== milestone) return false;
      return true;
    });
  }

  async updateTask(taskId: string, patch: UpdateTaskInput, expectedRevision?: number): Promise<Task> {
    return this.storage.withWriteLock(async () => {
      const task = await this.getTask(taskId);
      if (expectedRevision !== undefined && task.revision !== expectedRevision) {
        throw new RevisionConflictError(`task ${taskId}`, expectedRevision, task.revision);
      }

      if (patch.milestone !== undefined) {
        await this.validateMilestoneRef(patch.milestone);
      }

      let dependencies = task.dependencies;
      if (patch.dependencies !== undefined) {
        const allTasks = await this.listTasks();
        const graph = new Map(allTasks.map((item) => [item.id, item.dependencies]));
        dependencies = validateDependencies('Task', taskId, patch.dependencies, graph);
      }

      if (patch.verificationPlan !== undefined && patch.verificationPlan.length === 0) {
        throw new ValidationError('Every task needs a verification plan.');
      }

      const updated = TaskSchema.parse({
        ...task,
        ...(patch.title === undefined ? {} : { title: patch.title }),
        ...(patch.objective === undefined ? {} : { objective: patch.objective }),
        ...(patch.why === undefined ? {} : { why: patch.why }),
        ...(patch.milestone === undefined ? {} : { milestone: patch.milestone }),
        ...(patch.allowedPaths === undefined ? {} : { allowed_paths: patch.allowedPaths }),
        ...(patch.verificationPlan === undefined ? {} : { verification_plan: patch.verificationPlan }),
        ...(patch.risk === undefined ? {} : { risk: patch.risk }),
        dependencies,
        updated_at: utcNow(),
        revision: task.revision + 1,
      });

      await this.storage.writeJson(this.storage.collectionPath('tasks', taskId), updated);
      return updated;
    });
  }

  async updateTaskStatus(
    taskId: string,
    status: Task['status'],
    options: { reason?: string; expectedRevision?: number; requireTrusted?: boolean } = {},
  ): Promise<Task> {
    return this.storage.withWriteLock(async () => {
      const task = await this.getTask(taskId);
      if (options.expectedRevision !== undefined && task.revision !== options.expectedRevision) {
        throw new RevisionConflictError(`task ${taskId}`, options.expectedRevision, task.revision);
      }

      if (!TASK_TRANSITIONS[task.status].includes(status)) {
        throw new GuardrailError(`Invalid task transition: ${task.status} -> ${status}`, 'INVALID_STATE');
      }

      let reopenHistory = task.reopen_history;
      if (task.status === 'done' && status === 'in_progress') {
        const reason = options.reason?.trim();
        if (!reason) {
          throw new ValidationError('A reason is required when reopening a completed task.');
        }
        reopenHistory = [...reopenHistory, { reason, reopened_at: utcNow() }];
      }

      if (status === 'in_progress') {
        const allTasks = await this.listTasks();
        const otherActive = allTasks.find((item) => item.id !== task.id && item.status === 'in_progress');
        if (otherActive) {
          throw new GuardrailError(
            `Task ${otherActive.id} is already in_progress. Pause, block, or complete it before starting ${task.id}.`,
            'INVALID_STATE',
          );
        }

        const taskMap = new Map(allTasks.map((item) => [item.id, item]));
        const unfinishedDeps = task.dependencies.filter((depId) => taskMap.get(depId)?.status !== 'done');
        if (unfinishedDeps.length > 0) {
          throw new GuardrailError(
            `Cannot start ${task.id} while dependencies are unfinished: ${unfinishedDeps.join(', ')}`,
            'INVALID_STATE',
          );
        }
      }

      if (status === 'done') {
        await this.verificationService.assertTaskVerifiable(task, {
          ...(options.requireTrusted === undefined ? {} : { requireTrusted: options.requireTrusted }),
        });
      }

      const updated = TaskSchema.parse({
        ...task,
        status,
        reopen_history: reopenHistory,
        updated_at: utcNow(),
        revision: task.revision + 1,
      });
      await this.storage.writeJson(this.storage.collectionPath('tasks', taskId), updated);
      return updated;
    });
  }

  async completeTask(
    taskId: string,
    expectedRevision?: number,
    options: { requireTrusted?: boolean } = {},
  ): Promise<Task> {
    return this.updateTaskStatus(taskId, 'done', {
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
      ...(options.requireTrusted === undefined ? {} : { requireTrusted: options.requireTrusted }),
    });
  }

  async getNextAction(milestoneFilter?: string): Promise<NextActionRecommendation | null> {
    const [milestones, allTasks] = await Promise.all([this.listMilestones(), this.listTasks()]);
    const scopedTasks = milestoneFilter ? allTasks.filter((task) => task.milestone === milestoneFilter) : allTasks;
    const taskMap = new Map(allTasks.map((task) => [task.id, task]));
    const milestoneOrder = new Map<string, number>();
    for (const milestone of milestones) {
      milestoneOrder.set(milestone.id, milestone.order);
      milestoneOrder.set(milestone.title, milestone.order);
    }

    const reviewTask = scopedTasks.find((task) => task.status === 'review');
    if (reviewTask) {
      return {
        task_id: reviewTask.id,
        title: reviewTask.title,
        objective: reviewTask.objective,
        milestone: reviewTask.milestone,
        status: reviewTask.status,
        rationale: 'Task is in review. Verify acceptance criteria and evidence before marking it done.',
      };
    }

    const activeTask = scopedTasks.find((task) => task.status === 'in_progress');
    if (activeTask) {
      return {
        task_id: activeTask.id,
        title: activeTask.title,
        objective: activeTask.objective,
        milestone: activeTask.milestone,
        status: activeTask.status,
        rationale: 'Continue the active in-progress task before starting a new slice.',
      };
    }

    const readyUnblocked = scopedTasks
      .filter((task) => task.status === 'ready')
      .filter((task) => task.dependencies.every((depId) => taskMap.get(depId)?.status === 'done'))
      .sort((a, b) => {
        const orderA = milestoneOrder.get(a.milestone) ?? Number.MAX_SAFE_INTEGER;
        const orderB = milestoneOrder.get(b.milestone) ?? Number.MAX_SAFE_INTEGER;
        return orderA - orderB || a.created_at.localeCompare(b.created_at);
      });

    const nextTask = readyUnblocked[0];
    if (!nextTask) return null;

    return {
      task_id: nextTask.id,
      title: nextTask.title,
      objective: nextTask.objective,
      milestone: nextTask.milestone,
      status: nextTask.status,
      rationale:
        nextTask.dependencies.length > 0
          ? 'Next ready task with all prerequisite dependencies completed.'
          : 'Next ready task in priority order.',
    };
  }
}
