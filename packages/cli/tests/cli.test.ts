import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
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

async function execCli(
  root: string,
  args: string[],
  interactiveInput?: string,
  extraCtx: { homeDir?: string; isTTY?: boolean } = {},
) {
  const out = makeBufferStream();
  const err = makeBufferStream();
  const input = new PassThrough() as PassThrough & { isTTY?: boolean };
  if (extraCtx.isTTY) Object.defineProperty(input, 'isTTY', { value: true });
  if (interactiveInput !== undefined) {
    input.end(interactiveInput);
  }
  const code = await runCli(['node', 'agent-guard', ...args], {
    projectRoot: root,
    ...(extraCtx.homeDir === undefined ? {} : { homeDir: extraCtx.homeDir }),
    stdout: out.stream,
    stderr: err.stream,
    streams: interactiveInput !== undefined ? { input, output: out.stream } : undefined,
  });
  return { code, stdout: out.read(), stderr: err.read() };
}

describe('AgentGuardrail CLI', () => {
  it('reports the version declared in package.json', async () => {
    const packageJson = JSON.parse(await readFile(path.join(CLI_DIR, 'package.json'), 'utf8')) as {
      version: string;
    };
    const res = await execCli(root, ['--version']);
    expect(res.code).toBe(0);
    expect(res.stdout.trim()).toBe(packageJson.version);
  });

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
    expect(res.stdout).toContain('Project Brief [draft]');
    expect(res.stdout).toContain('Scope [draft]');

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
    expect((await execCli(root, ['brief', 'approve', '--confirm'])).code).toBe(2);
    // Injected test streams are not the Core process-owned terminal and cannot authorize approval.
    expect((await execCli(root, ['brief', 'approve'], 'yes\n', { isTTY: true })).code).toBe(3);
    expect((await execCli(root, ['brief', 'validate'])).code).toBe(0);

    // Seed an already-approved fixture for downstream CLI workflow coverage.
    // Approval itself is covered by Core's terminal-boundary integration tests.
    const briefPath = path.join(root, '.agentguardrail', 'brief.json');
    const briefFixture = JSON.parse(await readFile(briefPath, 'utf8')) as { status: string; revision: number };
    briefFixture.status = 'approved';
    briefFixture.revision += 1;
    await writeFile(briefPath, JSON.stringify(briefFixture, null, 2), 'utf8');

    await execCli(root, ['scope', 'set', '--in-scope', 'Auth', 'Booking', '--non-goal', 'Payments']);
    expect((await execCli(root, ['scope', 'approve'])).code).toBe(3);
    expect((await execCli(root, ['scope', 'approve'], 'yes\n', { isTTY: true })).code).toBe(3);
    const scopePath = path.join(root, '.agentguardrail', 'scope.json');
    const scopeFixture = JSON.parse(await readFile(scopePath, 'utf8')) as { status: string; version: number };
    scopeFixture.status = 'approved';
    scopeFixture.version += 1;
    await writeFile(scopePath, JSON.stringify(scopeFixture, null, 2), 'utf8');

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
    expect((await execCli(root, ['scope', 'approve', proposal.id], 'yes\n', { isTTY: true })).code).toBe(0);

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
    expect((await execCli(root, ['scope', 'reject', p2.id])).code).toBe(3);
    expect((await execCli(root, ['scope', 'reject', p2.id], 'yes\n', { isTTY: true })).code).toBe(0);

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
    });
    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout)).toMatchObject({ name: 'Bin App' });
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

  it('supports skills list/install and mcp-config generation from CLI', async () => {
    const listed = await execCli(root, ['skills', 'list', '--json']);
    expect(listed.code).toBe(0);
    const skillItems = JSON.parse(listed.stdout) as Array<{ name: string; tier: string }>;
    expect(skillItems).toEqual(
      expect.arrayContaining([
        { name: 'project-kickoff', tier: 'core' },
        { name: 'anti-slop-code', tier: 'optional' },
        { name: 'anti-slop-copywriting', tier: 'optional' },
        { name: 'anti-slop-human', tier: 'optional' },
        { name: 'anti-slop-ui', tier: 'optional' },
      ]),
    );

    const dryInstall = await execCli(root, ['skills', 'install', '--target', 'claude-code', '--dry-run', '--json']);
    expect(dryInstall.code).toBe(0);
    expect(JSON.parse(dryInstall.stdout)).toMatchObject({
      target: 'claude-code',
      dryRun: true,
      selectedSkills: ['project-kickoff', 'scope-change-review', 'stay-on-track', 'verify-and-handoff'],
    });

    const optInInstall = await execCli(root, ['skills', 'install', '--target', 'cursor', '--with-antislop', '--json']);
    expect(optInInstall.code).toBe(0);
    const cursorInstalled = await readdir(path.join(root, '.cursor/skills'));
    expect(cursorInstalled.sort()).toEqual([
      'anti-slop-code',
      'anti-slop-copywriting',
      'anti-slop-human',
      'anti-slop-ui',
      'project-kickoff',
      'scope-change-review',
      'stay-on-track',
      'verify-and-handoff',
    ]);

    const invalidTarget = await execCli(root, ['skills', 'install', '--target', 'unknown-host']);
    expect(invalidTarget.code).toBe(2);

    const claudeCfg = await execCli(root, ['mcp-config', '--target', 'claude-code', '--json']);
    expect(claudeCfg.code).toBe(0);
    const parsedClaude = JSON.parse(claudeCfg.stdout) as { format: string; content: string };
    expect(parsedClaude.format).toBe('json');
    expect(JSON.parse(parsedClaude.content)).toMatchObject({
      mcpServers: {
        'agent-guardrail': {
          command: 'npx',
          args: ['-y', '@agent-guardrail/mcp-server'],
          env: { AGENT_GUARDRAIL_ROOT: root },
        },
      },
    });

    const codexCfg = await execCli(root, ['mcp-config', '--target', 'codex']);
    expect(codexCfg.code).toBe(0);
    expect(codexCfg.stdout).toContain('[mcp_servers.agent_guardrail]');
    expect(codexCfg.stdout).toContain(`AGENT_GUARDRAIL_ROOT = ${JSON.stringify(root)}`);
  });

  it('supports one-command setup (interactive + --yes), safe MCP merge, and non-destructive skills remove', async () => {
    await mkdir(path.join(root, '.claude/skills/custom-third-party'), { recursive: true });
    await writeFile(path.join(root, '.claude/skills/custom-third-party/SKILL.md'), '# keep me\n', 'utf8');
    await writeFile(
      path.join(root, '.mcp.json'),
      JSON.stringify({ mcpServers: { existing: { command: 'node', args: ['other.js'] } } }, null, 2),
      'utf8',
    );

    const setupInteractive = await execCli(root, ['setup'], '\ny\ny\n');
    expect(setupInteractive.code).toBe(0);
    expect(setupInteractive.stdout).toContain('Detected hosts: claude-code');

    const installedClaude = await readdir(path.join(root, '.claude/skills'));
    expect(installedClaude.sort()).toEqual([
      'anti-slop-code',
      'anti-slop-copywriting',
      'anti-slop-human',
      'anti-slop-ui',
      'custom-third-party',
      'project-kickoff',
      'scope-change-review',
      'stay-on-track',
      'verify-and-handoff',
    ]);

    const mergedMcp = JSON.parse(await readFile(path.join(root, '.mcp.json'), 'utf8')) as {
      mcpServers: Record<string, unknown>;
    };
    expect(mergedMcp.mcpServers.existing).toEqual({ command: 'node', args: ['other.js'] });
    expect(mergedMcp.mcpServers['agent-guardrail']).toMatchObject({
      command: 'npx',
      args: ['-y', '@agent-guardrail/mcp-server'],
    });

    const removed = await execCli(root, ['skills', 'remove', '--target', 'claude-code', '--json']);
    expect(removed.code).toBe(0);
    expect(await readdir(path.join(root, '.claude/skills'))).toEqual(['custom-third-party']);

    // Non-interactive Codex setup + idempotent repeat
    await mkdir(path.join(root, '.codex'), { recursive: true });
    const codexFirst = await execCli(root, ['setup', '--yes', '--target', 'codex', '--json']);
    expect(codexFirst.code).toBe(0);
    expect(JSON.parse(codexFirst.stdout).mcpResults[0]).toMatchObject({ status: 'created' });

    const codexSecond = await execCli(root, ['setup', '--yes', '--target', 'codex', '--json']);
    expect(codexSecond.code).toBe(0);
    expect(JSON.parse(codexSecond.stdout).mcpResults[0]).toMatchObject({ status: 'unchanged' });

    // Refuse corrupt JSON MCP config without overwriting
    await writeFile(path.join(root, '.mcp.json'), '{ invalid json', 'utf8');
    const corrupt = await execCli(root, ['setup', '--yes', '--target', 'claude-code']);
    expect(corrupt.code).toBe(4);
    expect(await readFile(path.join(root, '.mcp.json'), 'utf8')).toBe('{ invalid json');
    await rm(path.join(root, '.mcp.json'), { force: true });

    // Read-only inventory & global setup scope into isolated home directory
    await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'demo', scripts: { lint: 'biome' } }));
    const invRes = await execCli(root, ['inventory', '--json']);
    expect(invRes.code).toBe(0);
    expect(JSON.parse(invRes.stdout)).toMatchObject({
      guardrail_initialized: false,
      detected_stacks: ['nodejs'],
      package_summary: { name: 'demo', scripts: ['lint'] },
    });

    const fakeHome = await mkdtemp(path.join(os.tmpdir(), 'ag-fake-home-'));
    try {
      const globalSetup = await execCli(
        root,
        ['setup', '--global', '--target', 'antigravity', '--with-antislop', '--update', '--json'],
        undefined,
        { homeDir: fakeHome },
      );
      expect(globalSetup.code).toBe(0);
      expect(JSON.parse(globalSetup.stdout)).toMatchObject({ scope: 'global', writeMcp: false });
      const globalSkills = await readdir(path.join(fakeHome, '.gemini/config/skills'));
      expect(globalSkills).toContain('anti-slop-ui');
      expect(globalSkills).toContain('project-kickoff');
    } finally {
      await rm(fakeHome, { recursive: true, force: true });
    }

    // Deterministic anti-slop CLI audit & --with-hooks setup
    await writeFile(path.join(root, 'NOTES.md'), 'Unlock the power of testing.\n', 'utf8');
    const cleanAudit = await execCli(root, ['audit', '--path', 'package.json', '--fail-on-findings']);
    expect(cleanAudit.code).toBe(0);

    const flaggedAudit = await execCli(root, ['audit', '--fail-on-findings', '--json']);
    expect(flaggedAudit.code).toBe(1);
    expect(JSON.parse(flaggedAudit.stdout)).toMatchObject({ findings_count: 1 });

    await writeFile(path.join(root, '.claude/settings.json'), JSON.stringify({ theme: 'dark' }), 'utf8');
    const hookSetup = await execCli(root, [
      'setup',
      '--yes',
      '--target',
      'antigravity,claude-code',
      '--with-hooks',
      '--strict-hooks',
      '--json',
    ]);
    expect(hookSetup.code).toBe(0);
    const hookSetupJson = JSON.parse(hookSetup.stdout) as { hookResults: Array<{ status: string }> };
    expect(hookSetupJson.hookResults.map((r) => r.status)).toEqual(['created', 'merged']);

    const claudeSettings = JSON.parse(await readFile(path.join(root, '.claude/settings.json'), 'utf8')) as {
      theme: string;
      hooks: { PreToolUse: unknown[] };
    };
    expect(claudeSettings.theme).toBe('dark');
    expect(claudeSettings.hooks.PreToolUse.length).toBeGreaterThan(0);

    const agHooks = JSON.parse(await readFile(path.join(root, '.agents/hooks.json'), 'utf8')) as {
      'agent-guardrail': { PreToolUse: Array<{ hooks: Array<{ command: string }> }> };
    };
    expect(agHooks['agent-guardrail'].PreToolUse[0]?.hooks[0]?.command).toContain('--strict');
  });
});
