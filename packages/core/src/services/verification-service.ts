import { RevisionConflictError, ValidationError, VerificationRequiredError } from '../errors.js';
import {
  type Criterion,
  type Task,
  TaskSchema,
  utcNow,
  type Verification,
  VerificationSchema,
  type VerificationSummary,
  type VerificationTrustLevel,
} from '../models.js';
import type { StorageEngine } from '../storage.js';

export interface RecordVerificationOptions {
  provenance?: Verification['provenance'];
  command?: string;
  exitCode?: number;
  outputExcerpt?: string;
}

export interface AssertVerifiableOptions {
  requireTrusted?: boolean;
}

export class VerificationService {
  constructor(private readonly storage: StorageEngine) {}

  async listVerifications(taskId?: string): Promise<Verification[]> {
    const records = await this.storage.listCollection('evidence', VerificationSchema);
    const filtered = taskId ? records.filter((record) => record.task_id === taskId) : records;
    return filtered.sort((a, b) => a.recorded_at.localeCompare(b.recorded_at));
  }

  async summarizeVerifications(taskId: string): Promise<VerificationSummary> {
    const records = await this.listVerifications(taskId);
    let hostObservedPasses = 0;
    let humanConfirmedRecords = 0;
    let agentReportedPasses = 0;

    for (const record of records) {
      if (record.result === 'human_confirmed') {
        humanConfirmedRecords += 1;
      } else if (record.result === 'passed') {
        if (record.provenance === 'host_observed') hostObservedPasses += 1;
        else if (record.provenance === 'human_confirmed') humanConfirmedRecords += 1;
        else agentReportedPasses += 1;
      }
    }

    const passingRecords = hostObservedPasses + humanConfirmedRecords + agentReportedPasses;
    let trustLevel: VerificationTrustLevel = 'unverified';
    let advisory = 'No passing or human-confirmed verification evidence is recorded.';

    if (hostObservedPasses > 0) {
      trustLevel = 'host_observed';
      advisory = 'Verified with host-observed execution evidence.';
    } else if (humanConfirmedRecords > 0) {
      trustLevel = 'human_confirmed';
      advisory = 'Verified via explicit human confirmation.';
    } else if (agentReportedPasses > 0) {
      trustLevel = 'agent_reported_only';
      advisory =
        'Advisory: only agent_reported evidence exists (not host_observed or human_confirmed). Run a host-observed check or human confirmation for higher assurance.';
    }

    const latest = records.at(-1);
    return {
      task_id: taskId,
      trust_level: trustLevel,
      total_records: records.length,
      passing_records: passingRecords,
      host_observed_passes: hostObservedPasses,
      human_confirmed_records: humanConfirmedRecords,
      agent_reported_passes: agentReportedPasses,
      latest_recorded_at: latest?.recorded_at ?? null,
      advisory,
    };
  }

  async assertTaskVerifiable(task: Task, options: AssertVerifiableOptions = {}): Promise<VerificationSummary> {
    const required = task.acceptance_criteria.filter((criterion) => criterion.required);
    if (required.some((criterion) => criterion.status !== 'satisfied')) {
      throw new VerificationRequiredError('Required acceptance criteria are not all satisfied.');
    }

    const summary = await this.summarizeVerifications(task.id);
    if (summary.passing_records === 0) {
      throw new VerificationRequiredError('No passing or human-confirmed verification evidence is recorded.');
    }

    if (options.requireTrusted && summary.trust_level === 'agent_reported_only') {
      throw new VerificationRequiredError(
        'Trusted verification required: only agent_reported evidence is recorded. Provide host_observed evidence (with exit_code) or human_confirmed verification.',
      );
    }

    return summary;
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
    options: RecordVerificationOptions = {},
  ): Promise<Verification> {
    return this.storage.withWriteLock(async () => {
      await this.storage.readJson(this.storage.collectionPath('tasks', taskId), TaskSchema);

      let provenance: Verification['provenance'];
      if (result === 'human_confirmed') {
        if (options.provenance !== undefined && options.provenance !== 'human_confirmed') {
          throw new ValidationError("Verification result 'human_confirmed' requires provenance 'human_confirmed'.");
        }
        provenance = 'human_confirmed';
      } else {
        provenance = options.provenance ?? 'agent_reported';
        if (provenance === 'human_confirmed') {
          throw new ValidationError("Provenance 'human_confirmed' requires result 'human_confirmed'.");
        }
      }

      if (provenance === 'host_observed' && options.exitCode === undefined) {
        throw new ValidationError("Provenance 'host_observed' requires an integer exit_code.");
      }

      if (options.exitCode !== undefined) {
        if (!Number.isInteger(options.exitCode)) {
          throw new ValidationError('exit_code must be an integer.');
        }
        if (result === 'passed' && options.exitCode !== 0) {
          throw new ValidationError("A 'passed' verification cannot have a non-zero exit_code.");
        }
        if (result === 'failed' && options.exitCode === 0) {
          throw new ValidationError("A 'failed' verification cannot have exit_code 0.");
        }
      }

      const verification = VerificationSchema.parse({
        task_id: taskId,
        method,
        result,
        provenance,
        evidence,
        ...(options.command === undefined ? {} : { command: options.command }),
        ...(options.exitCode === undefined ? {} : { exit_code: options.exitCode }),
        ...(options.outputExcerpt === undefined ? {} : { output_excerpt: options.outputExcerpt }),
      });
      await this.storage.writeJson(this.storage.evidencePath(taskId, verification.id), verification);
      return verification;
    });
  }
}
