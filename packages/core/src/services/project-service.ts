import { lstat, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { requireCoreTerminalApproval } from '../approval.js';
import {
  ApprovalRequiredError,
  CorruptStateError,
  GuardrailError,
  NotInitializedError,
  RevisionConflictError,
  ValidationError,
} from '../errors.js';
import {
  AlignmentCheckSchema,
  type Brief,
  BriefSchema,
  DecisionSchema,
  type DoctorIssue,
  type DoctorReport,
  HandoffSchema,
  MilestoneSchema,
  type Project,
  ProjectSchema,
  type Scope,
  ScopeProposalSchema,
  ScopeSchema,
  TaskSchema,
  utcNow,
  VerificationSchema,
} from '../models.js';
import { BACKUP_DIR_NAME, COLLECTIONS, IDEMPOTENCY_FILE_NAME, LOCK_FILE_NAME, type StorageEngine } from '../storage.js';

export type BriefEditableFields = Partial<
  Pick<
    Brief,
    | 'outcome'
    | 'target_user'
    | 'problem'
    | 'proposed_solution'
    | 'primary_journey'
    | 'success_criteria'
    | 'constraints'
    | 'assumptions'
    | 'open_questions'
  >
>;

export class ProjectService {
  constructor(private readonly storage: StorageEngine) {}

  async initialize(name: string, overwrite = false): Promise<Project> {
    return this.storage.withWriteLock(
      async () => {
        const entries = (await readdir(this.storage.stateRoot)).filter((entry) => entry !== LOCK_FILE_NAME);
        if (entries.length > 0 && !overwrite) {
          throw new GuardrailError(
            'An AgentGuardrail project already exists. Use it or back it up before reinitializing.',
            'INVALID_STATE',
          );
        }
        if (overwrite && entries.length > 0) {
          await requireCoreTerminalApproval(
            `Destructively overwrite the existing AgentGuardrail project with "${name}"?\nExisting state entries to be removed: ${entries.join(', ')}`,
          );
          await Promise.all(
            entries.map((entry) => rm(path.join(this.storage.stateRoot, entry), { recursive: true, force: true })),
          );
        }
        for (const folder of COLLECTIONS) {
          await this.storage.ensureSafeDirectory(this.storage.collectionDir(folder));
        }
        const project = ProjectSchema.parse({ name });
        await this.storage.writeJson(this.storage.stateFile('project.json'), project);
        await this.storage.writeJson(this.storage.stateFile('brief.json'), BriefSchema.parse({}));
        await this.storage.writeJson(this.storage.stateFile('scope.json'), ScopeSchema.parse({}));
        return project;
      },
      { createStateDir: true },
    );
  }

  async project(): Promise<Project> {
    return this.storage.readJson(this.storage.stateFile('project.json'), ProjectSchema);
  }

  async brief(): Promise<Brief> {
    return this.storage.readJson(this.storage.stateFile('brief.json'), BriefSchema);
  }

  async scope(): Promise<Scope> {
    return this.storage.readJson(this.storage.stateFile('scope.json'), ScopeSchema);
  }

  async saveBrief(fields: BriefEditableFields, expectedRevision?: number): Promise<Brief> {
    return this.storage.withWriteLock(async () => {
      const current = await this.brief();
      if (expectedRevision !== undefined && current.revision !== expectedRevision) {
        throw new RevisionConflictError('brief', expectedRevision, current.revision);
      }
      if (current.status === 'approved') {
        throw new ApprovalRequiredError(
          'Approved brief cannot be edited in place. Create a governed change proposal and obtain human approval.',
        );
      }
      const updated = BriefSchema.parse({
        ...current,
        ...fields,
        status: 'draft',
        updated_at: utcNow(),
        revision: current.revision + 1,
      });
      await this.storage.writeJson(this.storage.stateFile('brief.json'), updated);
      return updated;
    });
  }

  async approveBrief(expectedRevision?: number): Promise<Brief> {
    return this.storage.withWriteLock(async () => {
      const current = await this.brief();
      if (expectedRevision !== undefined && current.revision !== expectedRevision) {
        throw new RevisionConflictError('brief', expectedRevision, current.revision);
      }
      await requireCoreTerminalApproval(
        `Approve brief revision ${current.revision}?\nOutcome: ${current.outcome}\nTarget user: ${current.target_user}\nProblem: ${current.problem}`,
      );
      if (!current.outcome.trim() || !current.target_user.trim() || !current.problem.trim()) {
        throw new ValidationError('Brief needs an outcome, target user, and problem before approval.');
      }
      const updated = BriefSchema.parse({
        ...current,
        status: 'approved',
        updated_at: utcNow(),
        revision: current.revision + 1,
      });
      await this.storage.writeJson(this.storage.stateFile('brief.json'), updated);
      return updated;
    });
  }

  async saveScope(
    inScope: string[],
    nonGoals: string[],
    deferred: string[] = [],
    expectedVersion?: number,
  ): Promise<Scope> {
    return this.storage.withWriteLock(async () => {
      const current = await this.scope();
      if (expectedVersion !== undefined && current.version !== expectedVersion) {
        throw new RevisionConflictError('scope', expectedVersion, current.version);
      }
      if (current.status === 'approved') {
        throw new ApprovalRequiredError(
          'Approved scope cannot be replaced. Propose a scope change and obtain human approval.',
        );
      }
      const updated = ScopeSchema.parse({
        status: 'draft',
        in_scope: inScope,
        non_goals: nonGoals,
        deferred,
        version: current.version + 1,
        updated_at: utcNow(),
      });
      await this.storage.writeJson(this.storage.stateFile('scope.json'), updated);
      return updated;
    });
  }

  async approveScope(expectedVersion?: number): Promise<Scope> {
    return this.storage.withWriteLock(async () => {
      const current = await this.scope();
      if (expectedVersion !== undefined && current.version !== expectedVersion) {
        throw new RevisionConflictError('scope', expectedVersion, current.version);
      }
      await requireCoreTerminalApproval(
        `Approve MVP scope version ${current.version}?\nIn scope: ${current.in_scope.join('; ')}\nNon-goals: ${current.non_goals.join('; ')}\nDeferred: ${current.deferred.join('; ')}`,
      );
      if (current.in_scope.length === 0) {
        throw new ValidationError('Add at least one MVP scope item before approving scope.');
      }
      const updated = ScopeSchema.parse({
        ...current,
        status: 'approved',
        version: current.version + 1,
        updated_at: utcNow(),
      });
      await this.storage.writeJson(this.storage.stateFile('scope.json'), updated);
      return updated;
    });
  }

  async doctor(): Promise<DoctorReport> {
    const issues: DoctorIssue[] = [];
    const stateRel = this.storage.relativePath(this.storage.stateRoot);
    try {
      await this.storage.ensureInitialized();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown project state error.';
      const code = error instanceof GuardrailError ? error.code : 'PROJECT_NOT_INITIALIZED';
      return { ok: false, message, issues: [{ file: stateRel, code, message }] };
    }

    const checks: Array<{ file: string; run: () => Promise<unknown> }> = [
      { file: `${stateRel}/project.json`, run: () => this.project() },
      { file: `${stateRel}/brief.json`, run: () => this.brief() },
      { file: `${stateRel}/scope.json`, run: () => this.scope() },
    ];

    checks.push({
      file: `${stateRel}/${IDEMPOTENCY_FILE_NAME}`,
      run: async () => {
        try {
          return await this.storage.readJson(this.storage.stateFile(IDEMPOTENCY_FILE_NAME), {
            parse(value) {
              if (!value || typeof value !== 'object' || Array.isArray(value)) {
                throw new SyntaxError('Idempotency state must be a JSON object.');
              }
              return value;
            },
          });
        } catch (error) {
          if (error instanceof NotInitializedError) return undefined;
          throw error;
        }
      },
    });

    const collectionSchemas: Array<[string, { parse: (value: unknown) => unknown }]> = [
      ['milestones', MilestoneSchema],
      ['tasks', TaskSchema],
      ['proposals', ScopeProposalSchema],
      ['evidence', VerificationSchema],
      ['decisions', DecisionSchema],
      ['alignments', AlignmentCheckSchema],
      ['sessions', HandoffSchema],
    ];

    for (const [collection, schema] of collectionSchemas) {
      const dir = this.storage.collectionDir(collection);
      try {
        const dirInfo = await lstat(dir);
        if (dirInfo.isSymbolicLink()) {
          issues.push({
            file: this.storage.relativePath(dir),
            code: 'PATH_OUTSIDE_PROJECT',
            message: `Symlinked state directories are not allowed: ${this.storage.relativePath(dir)}`,
          });
          continue;
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        issues.push({
          file: this.storage.relativePath(dir),
          code: error instanceof GuardrailError ? error.code : 'INVALID_STATE',
          message: error instanceof Error ? error.message : 'Failed to inspect collection directory.',
        });
        continue;
      }

      const files = await readdir(dir)
        .then((names) => names.filter((name) => name.endsWith('.json') && name !== LOCK_FILE_NAME).sort())
        .catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return [];
          issues.push({
            file: this.storage.relativePath(dir),
            code: error instanceof GuardrailError ? error.code : 'INVALID_STATE',
            message: error instanceof Error ? error.message : 'Failed to inspect collection directory.',
          });
          return [];
        });

      for (const file of files) {
        if (file === BACKUP_DIR_NAME) continue;
        const fullPath = path.join(dir, file);
        checks.push({
          file: this.storage.relativePath(fullPath),
          run: () => this.storage.readJson(fullPath, schema),
        });
      }
    }

    for (const check of checks) {
      try {
        await check.run();
      } catch (error) {
        if (error instanceof CorruptStateError) {
          issues.push({
            file: error.file,
            code: error.code,
            message: error.message,
            ...(error.backupPath ? { backup_path: error.backupPath } : {}),
          });
        } else {
          issues.push({
            file: check.file,
            code: error instanceof GuardrailError ? error.code : 'INVALID_STATE',
            message: error instanceof Error ? error.message : 'Unknown validation error.',
          });
        }
      }
    }

    if (issues.length > 0) {
      return {
        ok: false,
        message: issues[0]?.message ?? 'Project state validation failed.',
        state_dir: this.storage.stateRoot,
        issues,
      };
    }

    return { ok: true, message: 'Project state is valid.', state_dir: this.storage.stateRoot, issues: [] };
  }
}
