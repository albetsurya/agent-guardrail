import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../src/commands.js';

const CLI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI_ENTRY = path.join(CLI_DIR, 'dist', 'index.js');

function makeBufferStream(): { stream: PassThrough; read: () => string } {
  const stream = new PassThrough();
  const chunks: string[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')));
  return { stream, read: () => chunks.join('') };
}

async function execCli(root: string, args: string[], interactiveInput?: string) {
  const out = makeBufferStream();
  const err = makeBufferStream();
  const input = new PassThrough();
  if (interactiveInput !== undefined) {
    input.end(interactiveInput);
  }
  const code = await runCli(['node', 'compass', ...args], {
    projectRoot: root,
    stdout: out.stream,
    stderr: err.stream,
    streams: interactiveInput !== undefined ? { input, output: out.stream } : undefined,
  });
  return { code, stdout: out.read(), stderr: err.read() };
}

describe('AgentGuardrail CLI', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'agent-guardrail-cli-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('supports interactive kickoff with defaults and defer', async () => {
    const answers = [
      'Course Booking',
      'Students book classes online',
      'Course owners and students',
      'Manual WhatsApp booking causes double-booking',
      'Login, Class list, Schedule booking',
      'defer',
      'y',
      'y',
      '',
    ].join('\n');

    const res = await execCli(root, ['init', '--interactive'], answers);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('Initialized AgentGuardrail project "Course Booking"');
    expect(res.stdout).toContain('Project Brief [approved]');
    expect(res.stdout).toContain('Scope [approved]');

    const status = await execCli(root, ['status']);
    expect(status.code).toBe(0);
    expect(status.stdout).toContain('AgentGuardrail — Course Booking');
  });

  it('runs the full CLI workflow and enforces exit codes 0, 1, 2, 3, and 4', async () => {
    // Exit 0: init
    expect((await execCli(root, ['init', '--name', 'CLI App', '--json'])).code).toBe(0);

    // Exit 1: refuse silent overwrite
    expect((await execCli(root, ['init', '--name', 'Replace'])).code).toBe(1);

    // Exit 2: validation error on empty brief
    expect((await execCli(root, ['brief', 'validate'])).code).toBe(2);

    // Exit 2: commander usage error & invalid export format
    expect((await execCli(root, ['task', 'show'])).code).toBe(2);
    expect((await execCli(root, ['export', '--format', 'xml'])).code).toBe(2);

    // Brief & scope setup
    await execCli(root, ['brief', 'set', '--outcome', 'Ship MVP', '--target-user', 'Creators', '--problem', 'Drift']);
    expect((await execCli(root, ['brief', 'approve'])).code).toBe(3);
    expect((await execCli(root, ['brief', 'approve', '--confirm'])).code).toBe(0);
    expect((await execCli(root, ['brief', 'validate'])).code).toBe(0);

    await execCli(root, ['scope', 'set', '--in-scope', 'Auth', 'Booking', '--non-goal', 'Payments']);
    expect((await execCli(root, ['scope', 'approve', '--confirm'])).code).toBe(0);

    // Milestones & tasks
    const mRes = await execCli(root, ['milestone', 'add', '--title', 'MVP', '--outcome', 'Core works', '--json']);
    expect(mRes.code).toBe(0);
    const milestone = JSON.parse(mRes.stdout) as { id: string };

    const tRes = await execCli(root, [
      'task',
      'add',
      '--title',
      'Build auth',
      '--objective',
      'Users can sign in',
      '--milestone',
      milestone.id,
      '--criteria',
      'Login succeeds',
      '--verify',
      'Run auth unit test',
      '--json',
    ]);
    expect(tRes.code).toBe(0);
    const task = JSON.parse(tRes.stdout) as {
      id: string;
      acceptance_criteria: Array<{ id: string }>;
    };
    const criterionId = task.acceptance_criteria[0]?.id ?? '';

    expect((await execCli(root, ['task', 'next'])).stdout).toContain(task.id);
    expect((await execCli(root, ['task', 'start', task.id])).code).toBe(0);
    expect((await execCli(root, ['task', 'review', task.id])).code).toBe(0);
    expect((await execCli(root, ['task', 'complete', task.id])).code).toBe(1);

    expect((await execCli(root, ['task', 'criterion', task.id, criterionId, '--status', 'satisfied'])).code).toBe(0);
    expect(
      (
        await execCli(root, [
          'task',
          'verify',
          task.id,
          '--method',
          'vitest',
          '--result',
          'passed',
          '--evidence',
          'auth.test.ts passed',
        ])
      ).code,
    ).toBe(0);
    expect((await execCli(root, ['task', 'complete', task.id])).code).toBe(0);
    expect((await execCli(root, ['task', 'show', task.id, '--verbose'])).stdout).toContain('auth.test.ts passed');

    // Scope proposal, alignment, decision, handoff, export
    const pRes = await execCli(root, [
      'scope',
      'propose',
      '--title',
      'Add referral',
      '--reason',
      'Growth idea',
      '--delta',
      'Referral codes',
      '--json',
    ]);
    const proposal = JSON.parse(pRes.stdout) as { id: string };
    expect((await execCli(root, ['scope', 'approve', proposal.id])).code).toBe(3);
    expect((await execCli(root, ['scope', 'approve', proposal.id, '--confirm'])).code).toBe(0);

    const p2Res = await execCli(root, [
      'scope',
      'propose',
      '--title',
      'Add crypto',
      '--reason',
      'Out of scope',
      '--json',
    ]);
    const p2 = JSON.parse(p2Res.stdout) as { id: string };
    expect((await execCli(root, ['scope', 'reject', p2.id, '--confirm'])).code).toBe(0);

    expect(
      (
        await execCli(root, [
          'alignment',
          'check',
          '--summary',
          'Add CSV export',
          '--status',
          'scope_change',
          '--rationale',
          'Not in MVP',
        ])
      ).code,
    ).toBe(0);

    expect(
      (
        await execCli(root, [
          'decision',
          'add',
          '--title',
          'Use session cookies',
          '--context',
          'Web app auth',
          '--rationale',
          'Simpler security',
        ])
      ).code,
    ).toBe(0);
    expect((await execCli(root, ['decision', 'list'])).stdout).toContain('Use session cookies');

    const hRes = await execCli(root, [
      'handoff',
      'create',
      '--summary',
      'Auth completed',
      '--next-action',
      'Build class list',
      '--json',
    ]);
    const handoff = JSON.parse(hRes.stdout) as { id: string };
    expect((await execCli(root, ['handoff', 'latest'])).stdout).toContain(handoff.id);
    expect((await execCli(root, ['handoff', 'show', handoff.id])).stdout).toContain('Auth completed');

    const exp = await execCli(root, ['export', '--format', 'markdown']);
    expect(exp.code).toBe(0);
    expect(exp.stdout).toContain('# CLI App — AgentGuardrail Export');
    expect(exp.stdout).toContain('Use session cookies');

    // Exit 4: corrupt state detected by doctor & repair --check
    await writeFile(path.join(root, '.agentguardrail', 'brief.json'), '{CORRUPT', 'utf8');
    expect((await execCli(root, ['doctor'])).code).toBe(4);
    expect((await execCli(root, ['repair', '--check'])).code).toBe(4);
  });

  it('executes the compiled CLI entrypoint over node subprocess with AGENT_GUARDRAIL_ROOT and provenance', async () => {
    const runSubprocess = (args: string[], envOverrides: Record<string, string>) =>
      new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
        const child = spawn(process.execPath, [CLI_ENTRY, ...args], {
          env: { ...process.env, ...envOverrides },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk: Buffer) => {
          stdout += chunk.toString('utf8');
        });
        child.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });
        child.once('error', reject);
        child.once('close', (code) => resolve({ code, stdout, stderr }));
      });

    const res = await runSubprocess(['init', '--name', 'Bin App', '--json'], {
      AGENT_GUARDRAIL_ROOT: root,
      BUILD_COMPASS_ROOT: '/tmp/ignored-legacy-path',
    });
    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout)).toMatchObject({ name: 'Bin App' });

    const legacyRoot = await mkdtemp(path.join(os.tmpdir(), 'agent-guardrail-legacy-'));
    try {
      const legacyRes = await runSubprocess(['init', '--name', 'Legacy App', '--json'], {
        AGENT_GUARDRAIL_ROOT: '',
        BUILD_COMPASS_ROOT: legacyRoot,
      });
      expect(legacyRes.code).toBe(0);
      expect(JSON.parse(legacyRes.stdout)).toMatchObject({ name: 'Legacy App' });
    } finally {
      await rm(legacyRoot, { recursive: true, force: true });
    }
  });

  it('supports --provenance host_observed, --exit-code, and --require-trusted in CLI verify/complete', async () => {
    await execCli(root, ['init', '--name', 'Verify App']);
    const added = await execCli(root, [
      'task',
      'add',
      '--title',
      'Check provenance CLI',
      '--objective',
      'Verify CLI provenance options',
      '--criteria',
      'Host proof required',
      '--verify',
      'pnpm test',
      '--json',
    ]);
    const task = JSON.parse(added.stdout) as { id: string; acceptance_criteria: Array<{ id: string }> };
    await execCli(root, ['task', 'start', task.id]);
    await execCli(root, ['task', 'review', task.id]);
    await execCli(root, ['task', 'criterion', task.id, task.acceptance_criteria[0]?.id ?? '', '--status', 'satisfied']);

    const verifyAgent = await execCli(root, [
      'task',
      'verify',
      task.id,
      '--method',
      'pnpm test',
      '--result',
      'passed',
      '--evidence',
      'Agent claim',
      '--json',
    ]);
    expect(verifyAgent.code).toBe(0);
    expect(JSON.parse(verifyAgent.stdout)).toMatchObject({ provenance: 'agent_reported' });

    const blockedTrusted = await execCli(root, ['task', 'complete', task.id, '--require-trusted']);
    expect(blockedTrusted.code).toBe(1);
    expect(blockedTrusted.stderr).toContain('Trusted verification required');

    const verifyHost = await execCli(root, [
      'task',
      'verify',
      task.id,
      '--method',
      'pnpm test',
      '--result',
      'passed',
      '--provenance',
      'host_observed',
      '--command',
      'pnpm test',
      '--exit-code',
      '0',
      '--output',
      '20 passed',
      '--evidence',
      'Executed locally',
    ]);
    expect(verifyHost.code).toBe(0);
    expect(verifyHost.stdout).toContain('provenance=host_observed | exit=0');

    const completedTrusted = await execCli(root, ['task', 'complete', task.id, '--require-trusted', '--json']);
    expect(completedTrusted.code).toBe(0);
    expect(JSON.parse(completedTrusted.stdout)).toMatchObject({
      status: 'done',
      verification_summary: { trust_level: 'host_observed' },
    });
  });
});
