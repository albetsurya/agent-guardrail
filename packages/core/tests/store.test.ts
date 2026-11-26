import { lstat, mkdtemp, readdir, readFile, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ApprovalRequiredError,
  GuardrailError,
  ProjectStore,
  STATE_DIR,
  TaskSchema,
  VerificationRequiredError,
} from '../src/index.js';

describe('ProjectStore', () => {
  let root: string;
  let store: ProjectStore;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'agent-guardrail-'));
    store = new ProjectStore(root);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('initializes a project and reports valid state', async () => {
    const project = await store.initialize('Demo App');
    expect(project.name).toBe('Demo App');
    expect((await store.doctor()).ok).toBe(true);
    expect((await store.compass()).next_action).toBeNull();
  });

  it('does not overwrite an existing project by default', async () => {
    await store.initialize('Demo');
    await expect(store.initialize('Replace')).rejects.toBeInstanceOf(GuardrailError);
  });

  it('requires explicit confirmation for brief and scope approval', async () => {
    await store.initialize('Demo');
    await store.saveBrief({
      outcome: 'Launch a booking app',
      target_user: 'Tutors',
      problem: 'Manual booking is slow',
    });
    await expect(store.approveBrief(false)).rejects.toBeInstanceOf(ApprovalRequiredError);
    expect((await store.approveBrief(true)).status).toBe('approved');
    await store.saveScope(['Booking form'], ['Payment gateway']);
    await expect(store.approveScope(false)).rejects.toBeInstanceOf(ApprovalRequiredError);
    expect((await store.approveScope(true)).status).toBe('approved');
  });

  it('requires satisfied criteria and passing evidence before completion', async () => {
    await store.initialize('Demo');
    const task = await store.createTask({
      title: 'Build login',
      objective: 'Allow users to sign in',
      acceptanceCriteria: ['Users can sign in'],
      verificationPlan: ['Run auth tests'],
    });
    await store.updateTaskStatus(task.id, 'in_progress');
    await store.updateTaskStatus(task.id, 'review');
    await expect(store.completeTask(task.id)).rejects.toBeInstanceOf(VerificationRequiredError);
    const firstCriterion = task.acceptance_criteria[0];
    if (!firstCriterion) throw new Error('Expected one acceptance criterion.');
    await store.updateAcceptanceCriterion(task.id, firstCriterion.id, 'satisfied');
    await expect(store.completeTask(task.id)).rejects.toBeInstanceOf(VerificationRequiredError);
    await store.recordVerification(task.id, 'vitest', 'passed', '1 test passed');
    expect((await store.completeTask(task.id)).status).toBe('done');
  });

  it('requires approval before changing approved scope', async () => {
    await store.initialize('Demo');
    await store.saveScope(['Landing page'], ['Payments']);
    await store.approveScope(true);
    await expect(store.saveScope(['New scope'], [])).rejects.toBeInstanceOf(ApprovalRequiredError);
    const proposal = await store.proposeScopeChange('Add contact form', 'Users need contact', 'Low complexity', [
      'Contact form',
    ]);
    await expect(store.decideScopeChange(proposal.id, 'approved', false)).rejects.toBeInstanceOf(ApprovalRequiredError);
    await store.decideScopeChange(proposal.id, 'approved', true);
    expect((await store.scope()).in_scope).toContain('Contact form');
  });

  it('rejects traversal-like record IDs', async () => {
    await store.initialize('Demo');
    await expect(store.getTask('../../secret')).rejects.toBeInstanceOf(GuardrailError);
  });

  it.skipIf(process.platform === 'win32')(
    'rejects a symlinked state root before writing outside the project',
    async () => {
      const outside = await mkdtemp(path.join(os.tmpdir(), 'agent-guardrail-outside-'));
      try {
        await symlink(outside, path.join(root, STATE_DIR), 'dir');
        await expect(store.initialize('Unsafe')).rejects.toBeInstanceOf(GuardrailError);
        await expect(lstat(path.join(outside, 'tasks'))).rejects.toMatchObject({ code: 'ENOENT' });
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(process.platform === 'win32')(
    'rejects a symlinked collection before creating data outside the project',
    async () => {
      const outside = await mkdtemp(path.join(os.tmpdir(), 'agent-guardrail-outside-'));
      try {
        await store.initialize('Demo');
        await rm(path.join(root, STATE_DIR, 'tasks'), { recursive: true, force: true });
        await symlink(outside, path.join(root, STATE_DIR, 'tasks'), 'dir');
        await expect(
          store.createTask({
            title: 'Unsafe write',
            objective: 'Must remain inside project root',
            acceptanceCriteria: ['No external files created'],
            verificationPlan: ['Inspect the outside directory'],
          }),
        ).rejects.toBeInstanceOf(GuardrailError);
        expect(await readdir(outside)).toEqual([]);
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    },
  );

  it('creates and retrieves a session handoff', async () => {
    await store.initialize('Demo');
    const created = await store.createHandoff({ summary: 'Login flow scaffolded', nextAction: 'Add auth tests' });
    expect((await store.latestHandoff())?.id).toBe(created.id);
  });

  it('validates the canonical task.json template against TaskSchema', async () => {
    const templatePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../templates/task.json');
    const raw = await readFile(templatePath, 'utf8');
    const parsed = TaskSchema.parse(JSON.parse(raw) as unknown);
    expect(parsed.id).toBe('TASK-0123ABCD');
    expect(parsed.status).toBe('backlog');
  });
});
