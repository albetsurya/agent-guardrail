import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  access,
  type FileHandle,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { CorruptStateError, GuardrailError, NotInitializedError, ValidationError } from './errors.js';

export const STATE_DIR = '.agentguardrail';
export const COLLECTIONS = new Set([
  'milestones',
  'tasks',
  'proposals',
  'evidence',
  'decisions',
  'alignments',
  'sessions',
]);
export const LOCK_FILE_NAME = '.write.lock';
export const BACKUP_DIR_NAME = '.backups';
export const IDEMPOTENCY_FILE_NAME = '.idempotency.json';
const MAX_IDEMPOTENCY_KEYS = 200;

interface IdempotencyRecord<T = unknown> {
  request_hash: string;
  result: T;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, entry]) => [key, canonicalize(entry)]),
    );
  }
  return value;
}
const ID_PATTERN = /^[A-Z][A-Z0-9-]{2,80}$/;

const inProcessQueues = new Map<string, Promise<void>>();
const activeLockQueueKey = new AsyncLocalStorage<string>();

export interface StorageOptions {
  lockTimeoutMs?: number;
  /** @deprecated Lock files are never reclaimed automatically; retained for source compatibility. */
  lockStaleMs?: number;
  lockRetryIntervalMs?: number;
  stateDir?: string;
}

interface LockPayload {
  token: string;
  pid: number;
  acquired_at: string;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function resolveProjectRoot(explicitRoot?: string): string {
  if (explicitRoot) return explicitRoot;
  const canonical = process.env.AGENT_GUARDRAIL_ROOT?.trim();
  if (canonical) return canonical;
  return process.cwd();
}

export class StorageEngine {
  readonly projectRoot: string;
  readonly stateRoot: string;
  private readonly lockTimeoutMs: number;
  private readonly lockRetryIntervalMs: number;

  constructor(projectRoot = resolveProjectRoot(), options: StorageOptions = {}) {
    this.projectRoot = path.resolve(projectRoot);
    const selectedStateDir = options.stateDir ?? STATE_DIR;
    this.stateRoot = path.join(this.projectRoot, selectedStateDir);
    this.lockTimeoutMs = options.lockTimeoutMs ?? 3000;
    this.lockRetryIntervalMs = options.lockRetryIntervalMs ?? 15;

    if (!this.stateRoot.startsWith(`${this.projectRoot}${path.sep}`)) {
      throw new GuardrailError('State directory resolves outside the project root.', 'PATH_OUTSIDE_PROJECT');
    }
  }

  relativePath(targetPath: string): string {
    return path.relative(this.projectRoot, targetPath).replace(/\\/g, '/');
  }

  stateFile(relativeName: string): string {
    return path.join(this.stateRoot, relativeName);
  }

  collectionDir(collection: string): string {
    if (!COLLECTIONS.has(collection)) {
      throw new ValidationError(`Invalid collection: ${collection}`);
    }
    return path.join(this.stateRoot, collection);
  }

  collectionPath(collection: string, itemId: string): string {
    if (!COLLECTIONS.has(collection) || !ID_PATTERN.test(itemId) || itemId.includes('..')) {
      throw new ValidationError('Invalid collection or record ID.');
    }
    return path.join(this.stateRoot, collection, `${itemId}.json`);
  }

  evidencePath(taskId: string, verificationId: string): string {
    if (
      !ID_PATTERN.test(taskId) ||
      !ID_PATTERN.test(verificationId) ||
      taskId.includes('..') ||
      verificationId.includes('..')
    ) {
      throw new ValidationError('Invalid task or verification ID.');
    }
    return path.join(this.stateRoot, 'evidence', `${taskId}-${verificationId}.json`);
  }

  async ensureSafeDirectory(targetDirectory: string): Promise<void> {
    const relative = path.relative(this.projectRoot, targetDirectory);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new GuardrailError('Requested directory is outside the configured project root.', 'PATH_OUTSIDE_PROJECT');
    }

    const canonicalProjectRoot = await realpath(this.projectRoot);
    const parts = relative.split(path.sep).filter(Boolean);
    let current = this.projectRoot;

    for (const part of parts) {
      current = path.join(current, part);
      try {
        const info = await lstat(current);
        if (info.isSymbolicLink()) {
          throw new GuardrailError(
            `Symlinked state directories are not allowed: ${path.relative(this.projectRoot, current)}`,
            'PATH_OUTSIDE_PROJECT',
          );
        }
        if (!info.isDirectory()) {
          throw new GuardrailError(
            `Expected a directory: ${path.relative(this.projectRoot, current)}`,
            'INVALID_STATE',
          );
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        try {
          await mkdir(current, { mode: 0o700 });
        } catch (mkdirError) {
          if ((mkdirError as NodeJS.ErrnoException).code !== 'EEXIST') throw mkdirError;
        }
        const createdInfo = await lstat(current);
        if (createdInfo.isSymbolicLink() || !createdInfo.isDirectory()) {
          throw new GuardrailError(
            `Unsafe directory created: ${path.relative(this.projectRoot, current)}`,
            'PATH_OUTSIDE_PROJECT',
          );
        }
      }

      const resolved = await realpath(current);
      if (resolved !== canonicalProjectRoot && !resolved.startsWith(`${canonicalProjectRoot}${path.sep}`)) {
        throw new GuardrailError('Resolved directory escapes the project root.', 'PATH_OUTSIDE_PROJECT');
      }
    }
  }

  async assertSafePath(targetPath: string): Promise<void> {
    const relative = path.relative(this.projectRoot, targetPath);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new GuardrailError('Requested path is outside the configured project root.', 'PATH_OUTSIDE_PROJECT');
    }

    const parts = relative.split(path.sep).filter(Boolean);
    let current = this.projectRoot;
    for (const part of parts.slice(0, -1)) {
      current = path.join(current, part);
      try {
        const info = await lstat(current);
        if (info.isSymbolicLink()) {
          throw new GuardrailError(
            `Symlinked state directories are not allowed: ${path.relative(this.projectRoot, current)}`,
            'PATH_OUTSIDE_PROJECT',
          );
        }
        if (!info.isDirectory()) {
          throw new GuardrailError(
            `Expected a directory: ${path.relative(this.projectRoot, current)}`,
            'INVALID_STATE',
          );
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }

    try {
      const targetInfo = await lstat(targetPath);
      if (targetInfo.isSymbolicLink()) {
        throw new GuardrailError(
          `Symlinked state files are not allowed: ${path.relative(this.projectRoot, targetPath)}`,
          'PATH_OUTSIDE_PROJECT',
        );
      }
      if (targetInfo.isDirectory()) {
        throw new GuardrailError(`Expected a file: ${path.relative(this.projectRoot, targetPath)}`, 'INVALID_STATE');
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }

    try {
      const [resolvedParent, canonicalProjectRoot] = await Promise.all([
        realpath(path.dirname(targetPath)),
        realpath(this.projectRoot),
      ]);
      if (resolvedParent !== canonicalProjectRoot && !resolvedParent.startsWith(`${canonicalProjectRoot}${path.sep}`)) {
        throw new GuardrailError('Resolved path escapes the project root.', 'PATH_OUTSIDE_PROJECT');
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  private async readUtf8NoFollow(targetPath: string): Promise<string> {
    await this.assertSafePath(targetPath);
    const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
    let handle: FileHandle | undefined;
    try {
      handle = await open(targetPath, flags);
      return await handle.readFile({ encoding: 'utf8' });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        throw new NotInitializedError(`Required project state is missing: ${this.relativePath(targetPath)}`);
      }
      if (code === 'ELOOP') {
        throw new GuardrailError(
          `Symlinked state files are not allowed: ${this.relativePath(targetPath)}`,
          'PATH_OUTSIDE_PROJECT',
        );
      }
      throw error;
    } finally {
      await handle?.close().catch(() => undefined);
    }
  }

  private async writeTextAtomic(targetPath: string, content: string): Promise<void> {
    await this.assertSafePath(targetPath);
    await this.ensureSafeDirectory(path.dirname(targetPath));
    await this.assertSafePath(targetPath);

    const temporaryPath = path.join(path.dirname(targetPath), `.${path.basename(targetPath)}.${randomUUID()}.tmp`);
    try {
      await writeFile(temporaryPath, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      await this.assertSafePath(targetPath);
      await rename(temporaryPath, targetPath);
    } finally {
      await rm(temporaryPath, { force: true }).catch(() => undefined);
    }
  }

  async writeJson<T>(targetPath: string, data: T): Promise<void> {
    await this.writeTextAtomic(targetPath, `${JSON.stringify(data, null, 2)}\n`);
  }

  private async backupCorruptFile(targetPath: string, raw: string): Promise<string | undefined> {
    const backupDir = path.join(this.stateRoot, BACKUP_DIR_NAME);
    await this.ensureSafeDirectory(backupDir);

    const relToState = path
      .relative(this.stateRoot, targetPath)
      .replaceAll(path.sep, '__')
      .replaceAll(':', '_')
      .replaceAll('..', '_');
    const digest = createHash('sha256').update(raw).digest('hex').slice(0, 12);
    const existing = (await readdir(backupDir)).filter(
      (name) => name.startsWith(`${relToState}.`) && name.endsWith(`.${digest}.bak`),
    );
    if (existing.length > 0 && existing[0]) {
      return this.relativePath(path.join(backupDir, existing[0]));
    }

    const timestamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
    const backupPath = path.join(backupDir, `${relToState}.${timestamp}.${digest}.bak`);
    await this.writeTextAtomic(backupPath, raw);
    return this.relativePath(backupPath);
  }

  async readJson<T>(targetPath: string, schema: { parse: (value: unknown) => T }): Promise<T> {
    const raw = await this.readUtf8NoFollow(targetPath);
    try {
      return schema.parse(JSON.parse(raw) as unknown);
    } catch (error) {
      if (error instanceof SyntaxError || (error && typeof error === 'object' && 'issues' in error)) {
        const relFile = this.relativePath(targetPath);
        let backupPath: string | undefined;
        let backupWarning = '';
        try {
          backupPath = await this.backupCorruptFile(targetPath, raw);
        } catch {
          backupWarning = ' A backup could not be created; the original file was left unchanged.';
        }
        const recoveryHint = backupPath
          ? `Backup saved at ${backupPath}. Run 'agent-guard doctor' to inspect.`
          : `Run 'agent-guard doctor' to inspect.${backupWarning}`;
        throw new CorruptStateError(`Project state is invalid: ${relFile}. ${recoveryHint}`, relFile, backupPath);
      }
      throw error;
    }
  }

  async listCollection<T>(collection: string, schema: { parse: (value: unknown) => T }): Promise<T[]> {
    const folder = this.collectionDir(collection);
    await this.assertSafePath(path.join(folder, '_probe.json')).catch((error) => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    });
    try {
      const folderInfo = await lstat(folder);
      if (folderInfo.isSymbolicLink()) {
        throw new GuardrailError(
          `Symlinked state directories are not allowed: ${this.relativePath(folder)}`,
          'PATH_OUTSIDE_PROJECT',
        );
      }
      const files = (await readdir(folder)).filter((name) => name.endsWith('.json')).sort();
      return await Promise.all(files.map((file) => this.readJson(path.join(folder, file), schema)));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  async ensureInitialized(): Promise<void> {
    try {
      const info = await lstat(this.stateRoot);
      if (info.isSymbolicLink()) {
        throw new GuardrailError(`Symlinked state directories are not allowed: ${STATE_DIR}`, 'PATH_OUTSIDE_PROJECT');
      }
      await access(this.stateRoot, constants.R_OK);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotInitializedError();
      }
      throw error;
    }
  }

  /**
   * Serializes mutations within this process and across processes using an
   * atomic exclusive lockfile inside `.agentguardrail/`.
   */
  async withWriteLock<T>(operation: () => Promise<T>, options: { createStateDir?: boolean } = {}): Promise<T> {
    if (options.createStateDir) {
      await this.ensureSafeDirectory(this.stateRoot);
    } else {
      await this.ensureInitialized();
      await this.ensureSafeDirectory(this.stateRoot);
    }

    const queueKey = await realpath(this.stateRoot);
    if (activeLockQueueKey.getStore() === queueKey) {
      return await operation();
    }

    const previous = inProcessQueues.get(queueKey) ?? Promise.resolve();

    let releaseQueue!: () => void;
    const currentQueue = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });
    inProcessQueues.set(queueKey, currentQueue);

    await previous;

    const lockPath = path.join(this.stateRoot, LOCK_FILE_NAME);
    const token = randomUUID();
    const deadline = Date.now() + this.lockTimeoutMs;

    try {
      while (true) {
        try {
          const handle = await open(
            lockPath,
            constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0),
            0o600,
          );
          try {
            const payload: LockPayload = { token, pid: process.pid, acquired_at: new Date().toISOString() };
            await handle.writeFile(JSON.stringify(payload), 'utf8');
          } finally {
            await handle.close();
          }
          break;
        } catch (error) {
          const err = error as NodeJS.ErrnoException;
          const isContention = err.code === 'EEXIST' || err.code === 'EPERM' || err.code === 'EBUSY';
          if (!isContention) throw error;

          const lockInfo = await lstat(lockPath).catch(() => null);
          if (lockInfo?.isSymbolicLink()) {
            throw new GuardrailError(
              `Symlinked lockfile is not allowed: ${this.relativePath(lockPath)}`,
              'PATH_OUTSIDE_PROJECT',
            );
          }

          if (Date.now() >= deadline) {
            throw new GuardrailError(
              'Timed out waiting for another AgentGuardrail write operation to finish. Inspect the lock owner before manually removing .agentguardrail/.write.lock.',
              'LOCK_TIMEOUT',
            );
          }
          await delay(this.lockRetryIntervalMs);
        }
      }

      return await activeLockQueueKey.run(queueKey, operation);
    } finally {
      try {
        const raw = await readFile(lockPath, 'utf8').catch(() => null);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<LockPayload>;
          if (parsed.token === token) {
            await rm(lockPath, { force: true });
          }
        }
      } catch {
        // Best-effort release. Orphaned locks require explicit operator inspection.
      }
      if (inProcessQueues.get(queueKey) === currentQueue) {
        inProcessQueues.delete(queueKey);
      }
      releaseQueue();
    }
  }

  async withIdempotency<T>(
    scope: string,
    key: string | undefined,
    request: unknown,
    operation: () => Promise<T>,
  ): Promise<T> {
    if (key === undefined) {
      return operation();
    }
    const normalizedKey = key.trim();
    if (!normalizedKey) {
      throw new ValidationError('idempotency_key must not be empty.');
    }

    let serializedRequest: string | undefined;
    try {
      serializedRequest = JSON.stringify(canonicalize(request));
    } catch {
      throw new ValidationError('Idempotency request parameters must be JSON-serializable.');
    }
    if (serializedRequest === undefined) {
      throw new ValidationError('Idempotency request parameters must be JSON-serializable.');
    }
    const requestHash = createHash('sha256').update(serializedRequest).digest('hex');

    return this.withWriteLock(async () => {
      const storePath = this.stateFile(IDEMPOTENCY_FILE_NAME);
      let entries: Record<string, unknown> = {};
      try {
        entries = await this.readJson(storePath, {
          parse(value) {
            if (!value || typeof value !== 'object' || Array.isArray(value)) {
              throw new SyntaxError('Idempotency state must be a JSON object.');
            }
            return value as Record<string, unknown>;
          },
        });
      } catch (error) {
        if (!(error instanceof NotInitializedError)) {
          throw error;
        }
      }

      const compositeKey = `${scope}:${normalizedKey}`;
      if (Object.hasOwn(entries, compositeKey)) {
        const existing = entries[compositeKey] as Partial<IdempotencyRecord<T>> | null;
        if (
          !existing ||
          typeof existing !== 'object' ||
          typeof existing.request_hash !== 'string' ||
          !('result' in existing)
        ) {
          throw new ValidationError(
            'This idempotency key was created by an older version and is not bound to request parameters. Retry with a new idempotency_key.',
          );
        }
        if (existing.request_hash !== requestHash) {
          throw new ValidationError(
            'This idempotency_key was already used with different request parameters. Use a new key for a different operation.',
          );
        }
        return existing.result as T;
      }

      const result = await operation();
      const record: IdempotencyRecord<T> = { request_hash: requestHash, result };
      const nextEntries: Record<string, unknown> = { ...entries, [compositeKey]: record };
      const keys = Object.keys(nextEntries);
      if (keys.length > MAX_IDEMPOTENCY_KEYS) {
        for (const oldKey of keys.slice(0, keys.length - MAX_IDEMPOTENCY_KEYS)) {
          delete nextEntries[oldKey];
        }
      }
      await this.writeJson(storePath, nextEntries);
      return result;
    });
  }
}
