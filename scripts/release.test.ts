import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { checkSkillSync, installSkills, syncSkills } from './skills.mjs';

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('Phase 4 & 5 Platform Adapters, Security & Pack Verification', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
    tempDirs.length = 0;
  });

  async function makeTempDir(prefix: string): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  it('keeps all five platform adapter skill trees synchronized with canonical skills/', async () => {
    const diffs = await checkSkillSync(REPO_ROOT);
    expect(diffs).toEqual([]);
  });

  it('supports skill installation dry-run, backup before overwrite, and drift repair', async () => {
    const targetProject = await makeTempDir('agent-guardrail-skill-install-');

    const dryActions = await installSkills({
      repoRoot: REPO_ROOT,
      target: 'opencode',
      dest: targetProject,
      dryRun: true,
    });
    expect(dryActions.some((line) => line.includes('install'))).toBe(true);
    await expect(readdir(targetProject)).resolves.toEqual([]);

    await installSkills({ repoRoot: REPO_ROOT, target: 'opencode', dest: targetProject });
    const installedSkill = path.join(targetProject, '.opencode/skills/project-kickoff/SKILL.md');
    const original = await readFile(installedSkill, 'utf8');
    await writeFile(installedSkill, '# modified locally\n', 'utf8');

    const overwriteActions = await installSkills({
      repoRoot: REPO_ROOT,
      target: 'opencode',
      dest: targetProject,
      backup: true,
    });
    expect(overwriteActions.some((line) => line.includes('backup'))).toBe(true);
    expect(await readFile(installedSkill, 'utf8')).toBe(original);

    const backups = await readdir(path.join(targetProject, '.agentguardrail-skill-backups'));
    expect(backups).toHaveLength(1);
    const backedUpFile = await readFile(
      path.join(targetProject, '.agentguardrail-skill-backups', backups[0] ?? '', 'project-kickoff/SKILL.md'),
      'utf8',
    );
    expect(backedUpFile).toBe('# modified locally\n');

    // Sync drift detection and repair inside an isolated repo copy
    const mockRepo = await makeTempDir('ag-mock-repo-');
    await mkdir(path.join(mockRepo, 'skills/project-kickoff'), { recursive: true });
    await writeFile(path.join(mockRepo, 'skills/project-kickoff/SKILL.md'), '# canonical\n', 'utf8');
    expect((await checkSkillSync(mockRepo)).length).toBeGreaterThan(0);
    await syncSkills({ repoRoot: mockRepo });
    expect(await checkSkillSync(mockRepo)).toEqual([]);
  });

  it('installs core skills by default, allows opt-in anti-slop skills, and warns on overlapping host folders', async () => {
    const defaultTarget = await makeTempDir('agent-guardrail-core-only-');
    await installSkills({ repoRoot: REPO_ROOT, target: 'claude-code', dest: defaultTarget });
    const defaultInstalled = await readdir(path.join(defaultTarget, '.claude/skills'));
    expect(defaultInstalled.sort()).toEqual([
      'project-kickoff',
      'scope-change-review',
      'stay-on-track',
      'verify-and-handoff',
    ]);

    const optInTarget = await makeTempDir('agent-guardrail-opt-in-');
    await mkdir(path.join(optInTarget, '.claude/skills'), { recursive: true });
    const actions = await installSkills({
      repoRoot: REPO_ROOT,
      target: 'opencode',
      dest: optInTarget,
      withAntislop: true,
    });
    expect(actions.some((line) => line.startsWith('warning: opencode also reads .claude/skills'))).toBe(true);
    const optInInstalled = await readdir(path.join(optInTarget, '.opencode/skills'));
    expect(optInInstalled.sort()).toEqual([
      'anti-slop-code',
      'anti-slop-copywriting',
      'anti-slop-human',
      'anti-slop-ui',
      'project-kickoff',
      'scope-change-review',
      'stay-on-track',
      'verify-and-handoff',
    ]);

    const customTarget = await makeTempDir('agent-guardrail-custom-skills-');
    await mkdir(path.join(customTarget, '.cursor/skills/user-custom-skill'), { recursive: true });
    await writeFile(path.join(customTarget, '.cursor/skills/user-custom-skill/SKILL.md'), '# user skill\n', 'utf8');
    await installSkills({
      repoRoot: REPO_ROOT,
      target: 'cursor',
      dest: customTarget,
      skills: ['project-kickoff', 'anti-slop-code'],
    });
    const customInstalled = await readdir(path.join(customTarget, '.cursor/skills'));
    expect(customInstalled.sort()).toEqual(['anti-slop-code', 'project-kickoff', 'user-custom-skill']);

    await expect(
      installSkills({
        repoRoot: REPO_ROOT,
        target: 'cursor',
        dest: customTarget,
        skills: ['../escape'],
      }),
    ).rejects.toThrow(/Invalid skill name/);

    await expect(
      installSkills({
        repoRoot: REPO_ROOT,
        target: 'cursor',
        dest: customTarget,
        skills: ['non-existent-skill'],
      }),
    ).rejects.toThrow(/Unknown skill/);
  });

  it('validates JSON manifests across all five target platform adapters', async () => {
    const jsonFiles = [
      '.agents/plugins/marketplace.json',
      '.antigravity-plugin/plugin.json',
      '.claude-plugin/marketplace.json',
      '.cursor-plugin/marketplace.json',
      'hooks.json',
      'mcp_config.json',
      'adapters/claude-code/.claude-plugin/plugin.json',
      'adapters/claude-code/.mcp.json',
      'adapters/claude-code/hooks/hooks.json',
      'adapters/codex/.codex-plugin/plugin.json',
      'adapters/cursor/plugin.json',
      'adapters/cursor/mcp.json',
      'adapters/antigravity/.antigravity-plugin/plugin.json',
      'adapters/antigravity/hooks.json',
      'adapters/antigravity/mcp_config.json',
      'adapters/opencode/opencode.json',
    ];
    for (const relPath of jsonFiles) {
      const raw = await readFile(path.join(REPO_ROOT, relPath), 'utf8');
      expect(() => JSON.parse(raw)).not.toThrow();
    }
  });

  it('enforces local-first security invariants (no network clients or arbitrary shell spawning in src/)', async () => {
    const srcDirs = [
      path.join(REPO_ROOT, 'packages/core/src'),
      path.join(REPO_ROOT, 'packages/cli/src'),
      path.join(REPO_ROOT, 'packages/mcp-server/src'),
    ];

    const collectTs = async (dir: string): Promise<string[]> => {
      const entries = await readdir(dir, { withFileTypes: true });
      const results: string[] = [];
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          results.push(...(await collectTs(full)));
        } else if (entry.isFile() && entry.name.endsWith('.ts')) {
          results.push(full);
        }
      }
      return results;
    };

    for (const dir of srcDirs) {
      for (const file of await collectTs(dir)) {
        const content = await readFile(file, 'utf8');
        expect(content).not.toMatch(/\b(child_process|execSync|spawnSync|fetch\(|node:http|node:https)\b/);
      }
    }
  });

  it('packs clean workspace tarballs without tests, .tsbuildinfo, .env, or state dir leakage', async () => {
    const packDir = await makeTempDir('agent-guardrail-pack-');
    for (const pkg of ['core', 'cli', 'mcp-server']) {
      const pkgDir = path.join(REPO_ROOT, 'packages', pkg);
      const { stdout } = await execFileAsync('pnpm', ['pack', '--pack-destination', packDir], {
        cwd: pkgDir,
        shell: process.platform === 'win32',
      });
      const tgzName = stdout
        .trim()
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.endsWith('.tgz'));
      expect(tgzName).toBeTruthy();

      const tgzPath = path.isAbsolute(tgzName ?? '')
        ? (tgzName ?? '')
        : path.join(packDir, path.basename(tgzName ?? ''));
      const listing = await execFileAsync('tar', ['-tzf', path.basename(tgzPath)], {
        cwd: path.dirname(tgzPath),
      });
      const entries = listing.stdout.trim().split(/\r?\n/);
      expect(entries).toContain('package/dist/index.js');
      expect(entries).toContain('package/package.json');
      if (pkg === 'cli') {
        expect(entries).toContain('package/hooks/guardrail-hook.mjs');
        expect(entries).toContain('package/skills-lib.mjs');
        expect(entries).toContain('package/skills/project-kickoff/SKILL.md');
        expect(entries).toContain('package/skills/anti-slop-code/SKILL.md');
        expect(entries).toContain('package/skills/anti-slop-ui/SKILL.md');
        expect(entries).toContain('package/skills/anti-slop-human/SKILL.md');
      }
      expect(entries.some((entry) => entry.includes('.tsbuildinfo'))).toBe(false);
      expect(entries.some((entry) => entry.includes('/tests/'))).toBe(false);
      expect(entries.some((entry) => entry.includes('.agentguardrail'))).toBe(false);
      expect(entries.some((entry) => entry.includes('.env'))).toBe(false);
    }
  });

  it('enforces allowed_paths in advisory and strict modes in hooks/guardrail-hook.mjs', async () => {
    const projectDir = await makeTempDir('agent-guardrail-hook-');
    await mkdir(path.join(projectDir, '.agentguardrail/tasks'), { recursive: true });
    await writeFile(path.join(projectDir, '.agentguardrail/project.json'), JSON.stringify({ name: 'HookApp' }), 'utf8');
    await writeFile(
      path.join(projectDir, '.agentguardrail/tasks/TASK-001.json'),
      JSON.stringify({
        id: 'TASK-001',
        title: 'Edit core',
        status: 'in_progress',
        allowed_paths: ['src/'],
      }),
      'utf8',
    );

    const hookScript = path.join(REPO_ROOT, 'hooks/guardrail-hook.mjs');
    const sessionRes = await execFileAsync(process.execPath, [hookScript, '--event', 'session'], {
      cwd: projectDir,
      env: { ...process.env, AGENT_GUARDRAIL_ROOT: projectDir },
    });
    expect(sessionRes.stdout).toContain('HookApp');
    expect(sessionRes.stdout).toContain('TASK-001');

    const runPreWrite = (args: string[], payload: Record<string, unknown>) =>
      new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
        const child = execFile(
          process.execPath,
          [hookScript, '--event', 'pre-write', ...args],
          { cwd: projectDir, env: { ...process.env, AGENT_GUARDRAIL_ROOT: projectDir } },
          (error, stdout, stderr) => {
            if (error && typeof (error as { code?: unknown }).code !== 'number') {
              reject(error);
              return;
            }
            resolve({
              code: error ? Number((error as { code?: number }).code ?? 1) : 0,
              stdout,
              stderr,
            });
          },
        );
        child.stdin?.end(JSON.stringify(payload));
      });

    const allowed = await runPreWrite(['--host', 'antigravity', '--strict'], { file_path: 'src/app.ts' });
    expect(allowed.code).toBe(0);
    expect(JSON.parse(allowed.stdout)).toEqual({ allow_tool: true });

    const advisory = await runPreWrite(['--host', 'antigravity'], { file_path: 'docs/other.md' });
    expect(advisory.code).toBe(0);
    expect(advisory.stderr).toContain('Advisory');
    expect(JSON.parse(advisory.stdout)).toEqual({ allow_tool: true });

    const agDeny = await runPreWrite(['--host', 'antigravity', '--strict'], { file_path: 'docs/other.md' });
    expect(agDeny.code).toBe(0);
    expect(JSON.parse(agDeny.stdout)).toMatchObject({ allow_tool: false });

    const claudeDeny = await runPreWrite(['--host', 'claude-code', '--strict'], { file_path: 'docs/other.md' });
    expect(claudeDeny.code).toBe(2);
    expect(claudeDeny.stderr).toContain('Blocked');
  });
});
