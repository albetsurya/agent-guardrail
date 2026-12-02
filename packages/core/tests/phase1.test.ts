import { spawn } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/approval.js', () => ({
  requireCoreTerminalApproval: vi.fn().mockResolvedValue(undefined),
}));

import { requireCoreTerminalApproval } from '../src/approval.js';
import {
  CorruptStateError,
  DependencyCycleError,
  GuardrailError,
  LOCK_FILE_NAME,
  ProjectStore,
  RevisionConflictError,
  resolveProjectRoot,
  STATE_DIR,
  ValidationError,
  VerificationRequiredError,
} from '../src/index.js';

describe('Phase 1 Domain Core & Hardening', () => {
  let root: string;
  let store: ProjectStore;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'agent-guardrail-p1-'));
    store = new ProjectStore(root);
    await store.initialize('Phase One App');
  });

  it.skipIf(process.platform === 'win32')('creates the state directory with owner-only permissions', async () => {
    const info = await lstat(store.stateRoot);
    expect(info.mode & 0o077).toBe(0);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('manages milestones, ordering, status transitions, and detects dependency cycles', async () => {
    const m1 = await store.createMilestone({ title: 'Foundation', outcome: 'Core skeleton runs' });
    const m2 = await store.createMilestone({
      title: 'Booking Flow',
      outcome: 'Students book classes',
      dependencies: [m1.id],
    });
    expect(m1.order).toBe(1);
    expect(m2.order).toBe(2);

    const listed = await store.listMilestones();
    expect(listed.map((m) => m.id)).toEqual([m1.id, m2.id]);

    const active = await store.updateMilestoneStatus(m1.id, 'active');
    expect(active.status).toBe('active');
    expect(active.revision).toBe(2);
    await expect(store.updateMilestoneStatus(m1.id, 'planned')).resolves.toMatchObject({ status: 'planned' });
    await expect(store.updateMilestoneStatus(m1.id, 'completed')).rejects.toBeInstanceOf(GuardrailError);

    await expect(
      store.createMilestone({ title: 'Bad', outcome: 'Missing dep', dependencies: ['MIL-00000000'] }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('detects task dependency cycles, blocks unfinished dependencies, and computes next action', async () => {
    const m1 = await store.createMilestone({ title: 'M1', outcome: 'First', order: 1 });
    const m2 = await store.createMilestone({ title: 'M2', outcome: 'Second', order: 2 });

    const t1 = await store.createTask({
      title: 'Setup DB schema',
      objective: 'Create user schema',
      milestone: m1.id,
      acceptanceCriteria: ['Schema validates'],
      verificationPlan: ['Run unit test'],
    });
    const t2 = await store.createTask({
      title: 'Build signup',
      objective: 'Register student',
      milestone: m2.id,
      dependencies: [t1.id],
      acceptanceCriteria: ['Signup creates user'],
      verificationPlan: ['Run auth test'],
    });

    // t2 depends on t1, so updating t1 to depend on t2 introduces a cycle.
    await expect(store.updateTask(t1.id, { dependencies: [t2.id] })).rejects.toBeInstanceOf(DependencyCycleError);
    await expect(store.updateTask(t1.id, { dependencies: [t1.id] })).rejects.toBeInstanceOf(DependencyCycleError);

    // Cannot start t2 before t1 is done.
    await expect(store.updateTaskStatus(t2.id, 'in_progress')).rejects.toMatchObject({ code: 'INVALID_STATE' });

    // Next action picks unblocked t1.
    const next1 = await store.getNextAction();
    expect(next1?.task_id).toBe(t1.id);

    // Starting t1 blocks starting any other independent ready task (single active task rule).
    const t3 = await store.createTask({
      title: 'Write docs',
      objective: 'Add usage notes',
      milestone: m1.id,
      acceptanceCriteria: ['Docs saved'],
      verificationPlan: ['Review markdown'],
    });
    await store.updateTaskStatus(t1.id, 'in_progress');
    await expect(store.updateTaskStatus(t3.id, 'in_progress')).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect((await store.getNextAction())?.task_id).toBe(t1.id);

    // Complete t1; next action moves to t3 (milestone order 1) before t2 (milestone order 2).
    await store.updateTaskStatus(t1.id, 'review');
    const c1 = t1.acceptance_criteria[0];
    if (!c1) throw new Error('Expected criterion');
    await store.updateAcceptanceCriterion(t1.id, c1.id, 'satisfied');
    await store.recordVerification(t1.id, 'vitest', 'passed', '1 passed');
    await store.completeTask(t1.id);

    expect((await store.getNextAction())?.task_id).toBe(t3.id);
    expect((await store.getNextAction(m2.id))?.task_id).toBe(t2.id);

    // Reopening a done task requires a reason and preserves evidence.
    await expect(store.updateTaskStatus(t1.id, 'in_progress')).rejects.toBeInstanceOf(ValidationError);
    const reopened = await store.updateTaskStatus(t1.id, 'in_progress', { reason: 'Add missing index' });
    expect(reopened.status).toBe('in_progress');
    expect(reopened.reopen_history).toHaveLength(1);
    expect(await store.listVerifications(t1.id)).toHaveLength(1);
  });

  it('records append-only decisions and supports supersession without mutating prior files', async () => {
    const d1 = await store.recordDecision({
      title: 'Use JSON storage',
      context: 'Need simple local-first state',
      alternatives: ['SQLite', 'YAML'],
      rationale: 'Human-readable and zero native dependencies',
      consequences: ['Must use atomic writes and file locking'],
      author: 'human',
    });

    const d1Path = path.join(root, STATE_DIR, 'decisions', `${d1.id}.json`);
    const originalRaw = await readFile(d1Path, 'utf8');

    const d2 = await store.recordDecision({
      title: 'Use JSON with backup snapshots',
      context: 'Protect against manual edits',
      rationale: 'Add automatic .bak recovery snapshots on parse failures',
      supersedesId: d1.id,
    });

    // Prior file on disk remains byte-for-byte untouched.
    expect(await readFile(d1Path, 'utf8')).toBe(originalRaw);

    const all = await store.getDecisions();
    const d1View = all.find((item) => item.id === d1.id);
    expect(d1View?.status).toBe('superseded');
    expect(d1View?.superseded_by).toBe(d2.id);

    const activeOnly = await store.getDecisions({ includeSuperseded: false });
    expect(activeOnly.map((item) => item.id)).toEqual([d2.id]);

    const filtered = await store.getDecisions({ query: 'snapshot', limit: 1 });
    expect(filtered.map((item) => item.id)).toEqual([d2.id]);

    await expect(
      store.recordDecision({
        title: 'Double supersede',
        context: 'Test',
        rationale: 'Should fail',
        supersedesId: d1.id,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('records alignment checks and creates pending proposals on scope_change without self-approval', async () => {
    const aligned = await store.recordAlignmentCheck({
      requestSummary: 'Add login validation message',
      status: 'aligned',
      rationale: 'Part of approved authentication MVP',
    });
    expect(aligned.proposal).toBeNull();

    const drift = await store.recordAlignmentCheck({
      requestSummary: 'Add Stripe payment gateway',
      status: 'scope_change',
      rationale: 'Payment gateway is an explicit non-goal for MVP',
      impact: 'High complexity and compliance work',
      proposedDelta: ['Stripe checkout'],
    });
    expect(drift.proposal?.status).toBe('pending_approval');
    expect(drift.alignment.proposal_id).toBe(drift.proposal?.id);
    expect(await store.listAlignmentChecks()).toHaveLength(2);
    expect(await store.listProposals('pending_approval')).toHaveLength(1);
  });

  it('validates scope proposal deltas against the Rust policy contract limits', async () => {
    await expect(store.proposeScopeChange('Blank item', 'Invalid delta', '', ['   '])).rejects.toThrow(
      'Proposed scope items must not be blank.',
    );

    await expect(store.proposeScopeChange('Oversized item', 'Invalid delta', '', ['x'.repeat(4_097)])).rejects.toThrow(
      'Proposed scope items must be at most 4096 UTF-8 bytes.',
    );

    await expect(
      store.proposeScopeChange(
        'Too many items',
        'Invalid delta',
        '',
        Array.from({ length: 129 }, (_, i) => `Item ${i}`),
      ),
    ).rejects.toThrow('A scope proposal can contain at most 128 items.');

    await expect(
      store.proposeScopeChange('UTF-8 boundary', 'Valid delta', '', ['界'.repeat(1_365)]),
    ).resolves.toMatchObject({ status: 'pending_approval' });
  });

  it('does not apply a scope proposal until the baseline scope is approved', async () => {
    await store.saveScope(['Authentication'], ['Payments']);
    const proposal = await store.proposeScopeChange(
      'Add reporting',
      'The reporting view was requested after MVP approval.',
      'Adds a new reporting surface.',
      ['Reporting dashboard'],
    );

    await expect(store.decideScopeChange(proposal.id, 'approved', 'Accepted', proposal.revision)).rejects.toMatchObject(
      {
        code: 'INVALID_STATE',
        message: 'Scope changes can only be applied after the baseline scope has been approved.',
      },
    );
    expect(await store.getScopeWithProposals()).toMatchObject({
      status: 'draft',
      in_scope: ['Authentication'],
      pending_proposals: [expect.objectContaining({ id: proposal.id, status: 'pending_approval' })],
    });

    const baseline = await store.approveScope();
    expect(baseline.status).toBe('approved');
    const approvedProposal = await store.decideScopeChange(
      proposal.id,
      'approved',
      'Accepted after baseline approval',
      proposal.revision,
    );

    expect(approvedProposal.status).toBe('approved');
    expect(await store.scope()).toMatchObject({
      status: 'approved',
      in_scope: ['Authentication', 'Reporting dashboard'],
      version: baseline.version + 1,
    });
  });

  it('holds the write lock across the human approval prompt to prevent TOCTOU mutation', async () => {
    await store.saveScope(['Authentication'], ['Payments']);
    const approvedScope = await store.approveScope();
    const proposal = await store.proposeScopeChange(
      'Add reporting',
      'TOCTOU regression',
      'Adds reporting capability',
      ['Reporting dashboard'],
    );

    let signalApprovalEntered!: () => void;
    const approvalEntered = new Promise<void>((resolve) => {
      signalApprovalEntered = resolve;
    });
    let releaseApproval!: () => void;
    const approvalGate = new Promise<void>((resolve) => {
      releaseApproval = resolve;
    });
    vi.mocked(requireCoreTerminalApproval).mockImplementationOnce(async () => {
      signalApprovalEntered();
      await approvalGate;
    });

    const decision = store.decideScopeChange(proposal.id, 'approved', 'Confirmed', proposal.revision);
    await approvalEntered;

    let competingWriteFinished = false;
    const competingWrite = store
      .saveBrief({ outcome: 'Concurrent mutation attempt' })
      .then(() => {
        competingWriteFinished = true;
      });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(competingWriteFinished).toBe(false);

    releaseApproval();
    await Promise.all([decision, competingWrite]);
    expect(competingWriteFinished).toBe(true);
    expect(await store.scope()).toMatchObject({
      status: 'approved',
      version: approvedScope.version + 1,
      in_scope: ['Authentication', 'Reporting dashboard'],
    });
    expect((await store.brief()).outcome).toBe('Concurrent mutation attempt');
  });

  it('serializes concurrent approval attempts and prevents proposal replay', async () => {
    const baseline = await store.saveScope(['Authentication'], ['Payments']);
    await store.approveScope(baseline.version);
    const proposal = await store.proposeScopeChange(
      'Add reporting',
      'Concurrent approval regression',
      'Adds reporting capability',
      ['Reporting dashboard'],
    );

    const outcomes = await Promise.allSettled([
      store.decideScopeChange(proposal.id, 'approved', 'First approval', proposal.revision),
      store.decideScopeChange(proposal.id, 'approved', 'Replayed approval', proposal.revision),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(1);
    expect(await store.scope()).toMatchObject({
      status: 'approved',
      in_scope: ['Authentication', 'Reporting dashboard'],
      version: baseline.version + 2,
    });
    await expect(
      store.decideScopeChange(proposal.id, 'approved', 'Replay after completion', proposal.revision + 1),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('binds idempotency keys to canonical request parameters', async () => {
    let executions = 0;
    const request = { title: 'Create milestone', options: { risk: 'low', order: 1 } };
    const first = await store.withIdempotency('adversarial_test', 'replay-key', request, async () => {
      executions += 1;
      return { id: 'MIL-REPLAY', accepted: true };
    });
    const exactRetry = await store.withIdempotency(
      'adversarial_test',
      'replay-key',
      { options: { order: 1, risk: 'low' }, title: 'Create milestone' },
      async () => {
        executions += 1;
        return { id: 'MUST-NOT-RUN', accepted: true };
      },
    );

    expect(exactRetry).toEqual(first);
    expect(executions).toBe(1);
    await expect(
      store.withIdempotency(
        'adversarial_test',
        'replay-key',
        { ...request, title: 'Different operation' },
        async () => {
          executions += 1;
          return { id: 'MUST-NOT-RUN', accepted: true };
        },
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(executions).toBe(1);
  });

  it('enforces optimistic revision checks across mutable entities', async () => {
    const b1 = await store.saveBrief({ outcome: 'Goal', target_user: 'Builders', problem: 'Drift' });
    await store.saveBrief({ outcome: 'Goal v2' }, b1.revision);
    await expect(store.saveBrief({ outcome: 'Stale' }, b1.revision)).rejects.toBeInstanceOf(RevisionConflictError);

    const s1 = await store.saveScope(['Auth'], ['Payments']);
    await expect(store.saveScope(['Auth v2'], [], [], s1.version - 1)).rejects.toBeInstanceOf(RevisionConflictError);
    await expect(store.approveBrief(b1.revision)).rejects.toBeInstanceOf(RevisionConflictError);
    await expect(store.approveScope(s1.version - 1)).rejects.toBeInstanceOf(RevisionConflictError);

    const proposal = await store.proposeScopeChange('Add payments', 'Requested change');
    await expect(
      store.decideScopeChange(proposal.id, 'rejected', 'Nope', proposal.revision + 5),
    ).rejects.toBeInstanceOf(RevisionConflictError);

    const m = await store.createMilestone({ title: 'M1', outcome: 'Ship' });
    await expect(store.updateMilestoneStatus(m.id, 'active', m.revision + 1)).rejects.toBeInstanceOf(
      RevisionConflictError,
    );

    const task = await store.createTask({
      title: 'T1',
      objective: 'Obj',
      acceptanceCriteria: ['AC1'],
      verificationPlan: ['VP1'],
    });
    await expect(store.updateTask(task.id, { title: 'Stale' }, task.revision + 5)).rejects.toBeInstanceOf(
      RevisionConflictError,
    );
    await expect(
      store.updateTaskStatus(task.id, 'in_progress', { expectedRevision: task.revision + 5 }),
    ).rejects.toBeInstanceOf(RevisionConflictError);

    const criterion = task.acceptance_criteria[0];
    if (!criterion) throw new Error('Expected criterion');
    await expect(
      store.updateAcceptanceCriterion(task.id, criterion.id, 'satisfied', task.revision + 5),
    ).rejects.toBeInstanceOf(RevisionConflictError);
  });

  it('preserves corrupt state and reports when its backup cannot be created', async () => {
    const briefPath = path.join(root, STATE_DIR, 'brief.json');
    const corruptPayload = '{ "outcome": INVALID_JSON }';
    await writeFile(briefPath, corruptPayload, 'utf8');
    await writeFile(path.join(root, STATE_DIR, '.backups'), 'not a directory', 'utf8');

    await expect(store.brief()).rejects.toMatchObject({
      name: 'CorruptStateError',
      backupPath: undefined,
      message: expect.stringContaining('A backup could not be created'),
    });
    expect(await readFile(briefPath, 'utf8')).toBe(corruptPayload);
  });

  it('backs up corrupt JSON without overwriting it and reports details in doctor()', async () => {
    const briefPath = path.join(root, STATE_DIR, 'brief.json');
    const corruptPayload = '{ "schema_version": 1, "outcome": INVALID_JSON }';
    await writeFile(briefPath, corruptPayload, 'utf8');

    await expect(store.brief()).rejects.toBeInstanceOf(CorruptStateError);
    expect(await readFile(briefPath, 'utf8')).toBe(corruptPayload);

    const report = await store.doctor();
    expect(report.ok).toBe(false);
    const issue = report.issues?.find(
      (item) => item.file === `${STATE_DIR}/brief.json` || item.file?.replace(/\\/g, '/') === `${STATE_DIR}/brief.json`,
    );
    expect(issue?.code).toBe('CORRUPT_PROJECT_STATE');
    expect(issue?.backup_path).toBeTruthy();

    const backupDir = path.join(root, STATE_DIR, '.backups');
    const backups = await readdir(backupDir);
    expect(backups).toHaveLength(1);
    const backupContent = await readFile(path.join(backupDir, backups[0] ?? ''), 'utf8');
    expect(backupContent).toBe(corruptPayload);
  });

  it.skipIf(process.platform === 'win32')('rejects a symlinked leaf file on both read and write', async () => {
    const outside = await mkdtemp(path.join(os.tmpdir(), 'agent-guardrail-leaf-'));
    try {
      const outsideTarget = path.join(outside, 'secret.json');
      await writeFile(outsideTarget, '{"stolen":true}\n', 'utf8');
      const briefPath = path.join(root, STATE_DIR, 'brief.json');
      await rm(briefPath);
      await symlink(outsideTarget, briefPath);

      await expect(store.brief()).rejects.toMatchObject({ code: 'PATH_OUTSIDE_PROJECT' });
      await expect(store.saveBrief({ outcome: 'Should not write outside' })).rejects.toMatchObject({
        code: 'PATH_OUTSIDE_PROJECT',
      });
      expect(await readFile(outsideTarget, 'utf8')).toBe('{"stolen":true}\n');
      expect((await lstat(briefPath)).isSymbolicLink()).toBe(true);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('serializes concurrent mutations and never reclaims an existing lock automatically', async () => {
    await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        store.createTask({
          title: `Concurrent task ${index}`,
          objective: `Objective ${index}`,
          acceptanceCriteria: [`AC ${index}`],
          verificationPlan: [`Test ${index}`],
        }),
      ),
    );
    expect(await store.listTasks()).toHaveLength(8);
    await expect(lstat(path.join(root, STATE_DIR, LOCK_FILE_NAME))).rejects.toMatchObject({ code: 'ENOENT' });

    const lockPath = path.join(root, STATE_DIR, LOCK_FILE_NAME);
    const fastTimeoutStore = new ProjectStore(root, { lockTimeoutMs: 80, lockRetryIntervalMs: 10 });

    // Even a dead-owner lock is preserved for explicit, operator-controlled recovery.
    await writeFile(lockPath, JSON.stringify({ token: 'dead', pid: 999999, acquired_at: '2020-01-01T00:00:00.000Z' }));
    const past = new Date(Date.now() - 120_000);
    await utimes(lockPath, past, past);
    await expect(
      fastTimeoutStore.recordDecision({
        title: 'Blocked by orphan lock',
        context: 'An orphaned lock exists',
        rationale: 'Do not silently remove locks',
      }),
    ).rejects.toMatchObject({ code: 'LOCK_TIMEOUT' });
    expect(JSON.parse(await readFile(lockPath, 'utf8'))).toMatchObject({ token: 'dead', pid: 999999 });
    await rm(lockPath);

    const recovered = await store.recordDecision({
      title: 'Manual lock recovery',
      context: 'The operator verified the old owner was gone',
      rationale: 'Manual removal is explicit and auditable',
    });
    expect(recovered.id).toMatch(/^DEC-/);

    // An aged lock belonging to a live process must also remain untouched.
    const blocker = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 2000)'], { stdio: 'ignore' });
    try {
      await writeFile(
        lockPath,
        JSON.stringify({ token: 'live', pid: blocker.pid, acquired_at: new Date().toISOString() }),
      );
      await utimes(lockPath, past, past);
      await expect(fastTimeoutStore.saveBrief({ outcome: 'Contended' })).rejects.toMatchObject({
        code: 'LOCK_TIMEOUT',
      });
      expect(JSON.parse(await readFile(lockPath, 'utf8'))).toMatchObject({ token: 'live', pid: blocker.pid });
    } finally {
      blocker.kill('SIGKILL');
      await new Promise<void>((resolve) => blocker.once('close', () => resolve()));
      await rm(lockPath, { force: true });
    }

    // Peer process holding lock briefly should allow waiting store write to succeed after release.
    const peerScript = [
      "import fs from 'node:fs';",
      'const lockPath = process.argv[1];',
      'fs.writeFileSync(lockPath, JSON.stringify({ token: "peer", pid: process.pid, acquired_at: new Date().toISOString() }), { flag: "wx" });',
      'process.stdout.write("locked");',
      'setTimeout(() => { fs.rmSync(lockPath, { force: true }); process.exit(0); }, 80);',
    ].join(' ');
    const peer = spawn(process.execPath, ['--input-type=module', '-e', peerScript, lockPath], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let peerStderr = '';
    peer.stderr.on('data', (chunk: Buffer) => {
      peerStderr += chunk.toString('utf8');
    });
    await new Promise<void>((resolve, reject) => {
      peer.stdout.once('data', () => resolve());
      peer.once('error', reject);
      peer.once('close', (code) => {
        if (code !== 0) reject(new Error(`Peer exited early with code ${code}: ${peerStderr}`));
      });
    });
    const waitedBrief = await store.saveBrief({ outcome: 'Waited for peer lock' });
    expect(waitedBrief.outcome).toBe('Waited for peer lock');
    await new Promise<void>((resolve) => {
      if (peer.exitCode !== null) resolve();
      else peer.once('close', () => resolve());
    });
  });

  it('lists and retrieves handoffs by session ID', async () => {
    const h1 = await store.createHandoff({ summary: 'Step 1', nextAction: 'Step 2' });
    const h2 = await store.createHandoff({ summary: 'Step 2', nextAction: 'Step 3' });

    expect((await store.getHandoff(h1.id)).summary).toBe('Step 1');
    const all = await store.listHandoffs();
    expect(all.map((item) => item.id)).toContain(h1.id);
    expect(all.map((item) => item.id)).toContain(h2.id);
    expect(await store.listHandoffs(1)).toHaveLength(1);
  });

  it('deduplicates identical idempotent writes and rejects blank keys', async () => {
    const request = {
      title: 'Idempotent task',
      objective: 'Created once',
      acceptanceCriteria: ['Single task exists'],
      verificationPlan: ['List tasks'],
    };
    const first = await store.withIdempotency('create_task', 'retry-key-1', request, () =>
      store.createTask(request),
    );
    const second = await store.withIdempotency('create_task', 'retry-key-1', request, () =>
      store.createTask(request),
    );
    expect(second.id).toBe(first.id);
    expect(await store.listTasks()).toHaveLength(1);

    await expect(
      store.withIdempotency(
        'create_task',
        '   ',
        { title: 'Invalid key' },
        () =>
          store.createTask({
            title: 'Invalid key',
            objective: 'Rejected',
            acceptanceCriteria: ['Rejected'],
            verificationPlan: ['Rejected'],
          }),
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('backs up malformed and structurally invalid idempotency state', async () => {
    const idempotencyPath = path.join(root, STATE_DIR, '.idempotency.json');
    const malformed = '{"create_task:broken": ';
    await writeFile(idempotencyPath, malformed, 'utf8');

    await expect(store.withIdempotency('create_task', 'broken', {}, async () => 'should not run')).rejects.toBeInstanceOf(
      CorruptStateError,
    );
    expect(await readFile(idempotencyPath, 'utf8')).toBe(malformed);

    await writeFile(idempotencyPath, '[]', 'utf8');
    await expect(
      store.withIdempotency('create_task', 'array-state', {}, async () => 'should not run'),
    ).rejects.toBeInstanceOf(CorruptStateError);
    expect(await readFile(idempotencyPath, 'utf8')).toBe('[]');

    const backups = await readdir(path.join(root, STATE_DIR, '.backups'));
    expect(backups).toHaveLength(2);
    const contents = await Promise.all(
      backups.map((name) => readFile(path.join(root, STATE_DIR, '.backups', name), 'utf8')),
    );
    expect(contents).toEqual(expect.arrayContaining([malformed, '[]']));

    const report = await store.doctor();
    expect(report.ok).toBe(false);
    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: `${STATE_DIR}/.idempotency.json`,
          code: 'CORRUPT_PROJECT_STATE',
        }),
      ]),
    );
  });

  it('resolves AGENT_GUARDRAIL_ROOT before falling back to process.cwd()', () => {
    const prevCanonical = process.env.AGENT_GUARDRAIL_ROOT;
    try {
      process.env.AGENT_GUARDRAIL_ROOT = '/tmp/canonical-root';
      expect(resolveProjectRoot()).toBe('/tmp/canonical-root');
      expect(new ProjectStore().projectRoot).toBe(path.resolve('/tmp/canonical-root'));

      delete process.env.AGENT_GUARDRAIL_ROOT;
      expect(resolveProjectRoot()).toBe(process.cwd());
    } finally {
      if (prevCanonical === undefined) delete process.env.AGENT_GUARDRAIL_ROOT;
      else process.env.AGENT_GUARDRAIL_ROOT = prevCanonical;
    }
  });

  it('enforces verification provenance, exit code consistency, and requireTrusted gating', async () => {
    const milestone = await store.createMilestone({ title: 'Verify M1', outcome: 'Verified delivery' });
    const task = await store.createTask({
      title: 'Verify provenance',
      objective: 'Distinguish agent_reported vs host_observed vs human_confirmed',
      milestone: milestone.id,
      acceptanceCriteria: ['Checks pass'],
      verificationPlan: ['vitest run'],
    });

    await store.updateTaskStatus(task.id, 'in_progress');
    await store.updateTaskStatus(task.id, 'review');
    await store.updateAcceptanceCriterion(task.id, task.acceptance_criteria[0]?.id ?? '', 'satisfied');

    // host_observed requires integer exitCode and matching result
    await expect(
      store.recordVerification(task.id, 'vitest', 'passed', 'missing exit', { provenance: 'host_observed' }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      store.recordVerification(task.id, 'vitest', 'passed', 'bad exit', {
        provenance: 'host_observed',
        exitCode: 1,
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    // Record agent_reported verification only -> rejected when requireTrusted is true
    const agentVer = await store.recordVerification(task.id, 'vitest', 'passed', 'Agent claims 4 tests passed');
    expect(agentVer.provenance).toBe('agent_reported');
    await expect(store.completeTask(task.id, undefined, { requireTrusted: true })).rejects.toBeInstanceOf(
      VerificationRequiredError,
    );

    const summaryBefore = await store.summarizeVerifications(task.id);
    expect(summaryBefore.trust_level).toBe('agent_reported_only');

    // Record host_observed execution proof -> passes requireTrusted
    const hostVer = await store.recordVerification(task.id, 'vitest', 'passed', '4 passed (4)', {
      provenance: 'host_observed',
      command: 'pnpm test',
      exitCode: 0,
      outputExcerpt: 'Test Files 1 passed (1)',
    });
    expect(hostVer.provenance).toBe('host_observed');
    expect(hostVer.exit_code).toBe(0);

    const done = await store.completeTask(task.id, undefined, { requireTrusted: true });
    expect(done.status).toBe('done');
    expect((await store.summarizeVerifications(task.id)).trust_level).toBe('host_observed');
  });

  it('scans project manifests, stacks, and entry points read-only via InventoryService', async () => {
    await writeFile(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'sample-app', scripts: { test: 'vitest', build: 'tsc' } }),
      'utf8',
    );
    await writeFile(path.join(root, 'tsconfig.json'), '{}', 'utf8');
    await mkdir(path.join(root, 'src'), { recursive: true });
    await writeFile(path.join(root, 'src/index.ts'), 'export const ok = true;\n', 'utf8');

    const inventory = await store.inventory();
    expect(inventory.guardrail_initialized).toBe(true);
    expect(inventory.detected_stacks).toEqual(['nodejs', 'typescript']);
    expect(inventory.manifests).toEqual(['package.json', 'tsconfig.json']);
    expect(inventory.top_level_dirs).toContain('src');
    expect(inventory.entry_points).toContain('src/index.ts');
    expect(inventory.package_summary).toEqual({
      name: 'sample-app',
      scripts: ['build', 'test'],
    });
  });

  it('detects decorative comments, AI buzzwords, and placeholder text deterministically via AuditService', async () => {
    await mkdir(path.join(root, 'src'), { recursive: true });
    await writeFile(
      path.join(root, 'src/demo.ts'),
      [
        '// ===== AUTH SECTION =====',
        '// ✅ Validate token',
        'export function run() {',
        '  // TODO: improve',
        '  return 1;',
        '} // end function',
      ].join('\n'),
      'utf8',
    );
    await writeFile(
      path.join(root, 'README.md'),
      '# Demo\n\nUnlock the power of our next-level workflow. Lorem ipsum dolor sit amet.\n',
      'utf8',
    );

    const report = await store.audit();
    expect(report.files_scanned).toBe(2);
    expect(report.findings.map((item) => item.rule)).toEqual([
      'SLOP-COPY-01',
      'SLOP-COPY-02',
      'SLOP-CODE-01',
      'SLOP-CODE-02',
      'SLOP-CODE-04',
      'SLOP-CODE-03',
    ]);

    const cleanSrcDir = path.join(root, 'clean');
    await mkdir(cleanSrcDir, { recursive: true });
    await writeFile(path.join(cleanSrcDir, 'ok.ts'), 'export const value = 42;\n', 'utf8');
    const cleanReport = await store.audit({ targetPath: 'clean' });
    expect(cleanReport.findings_count).toBe(0);

    await expect(store.audit({ targetPath: '../escape' })).rejects.toThrow(/escapes project directory/);
  });
});
