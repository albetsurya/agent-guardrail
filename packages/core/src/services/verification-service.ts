import { RevisionConflictError, ValidationError, VerificationRequiredError } from '../errors.js';
import { type Criterion, type Task, TaskSchema, utcNow, type Verification, VerificationSchema } from '../models.js';
import type { StorageEngine } from '../storage.js';

export class VerificationService {
  constructor(private readonly storage: StorageEngine) {}

  async listVerifications(taskId?: string): Promise<Verification[]> {
    const records = await this.storage.listCollection('evidence', VerificationSchema);
    const filtered = taskId ? records.filter((record) => record.task_id === taskId) : records;
    return filtered.sort((a, b) => a.recorded_at.localeCompare(b.recorded_at));
  }

  async assertTaskVerifiable(task: Task): Promise<void> {
    const required = task.acceptance_criteria.filter((criterion) => criterion.required);
    if (required.some((criterion) => criterion.status !== 'satisfied')) {
      throw new VerificationRequiredError('Required acceptance criteria are not all satisfied.');
    }

    const records = await this.listVerifications(task.id);
    if (!records.some((record) => record.result === 'passed' || record.result === 'human_confirmed')) {
      throw new VerificationRequiredError('No passing or human-confirmed verification evidence is recorded.');
    }
  }

  async updateAcceptanceCriterion(
    taskId: string,
    criterionId: string,
    status: Criterion['status'],
    expectedRevision?: number,
  ): Promise<Task> {
    return this.storage.withWriteLock(async () => {
      const targetPath = this.storage.collectionPath('tasks', taskId);
      const task = await this.storage.readJson(targetPath, TaskSchema);
      if (expectedRevision !== undefined && task.revision !== expectedRevision) {
        throw new RevisionConflictError(`task ${taskId}`, expectedRevision, task.revision);
      }
      let found = false;
      const acceptanceCriteria = task.acceptance_criteria.map((criterion) => {
        if (criterion.id !== criterionId) return criterion;
        found = true;
        return { ...criterion, status };
      });
      if (!found) {
        throw new ValidationError(`Acceptance criterion not found: ${criterionId}`);
      }
      const updated = TaskSchema.parse({
        ...task,
        acceptance_criteria: acceptanceCriteria,
        updated_at: utcNow(),
        revision: task.revision + 1,
      });
      await this.storage.writeJson(targetPath, updated);
      return updated;
    });
  }

  async recordVerification(
    taskId: string,
    method: string,
    result: Verification['result'],
    evidence: string,
  ): Promise<Verification> {
    return this.storage.withWriteLock(async () => {
      await this.storage.readJson(this.storage.collectionPath('tasks', taskId), TaskSchema);
      const verification = VerificationSchema.parse({ task_id: taskId, method, result, evidence });
      await this.storage.writeJson(this.storage.evidencePath(taskId, verification.id), verification);
      return verification;
    });
  }
}
