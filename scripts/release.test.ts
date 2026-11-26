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

    const backups = await readdir(path.join(targetProject, '.buildcompass-skill-backups'));
    expect(backups).toHaveLength(1);
    const backedUpFile = await readFile(
      path.join(targetProject, '.buildcompass-skill-backups', backups[0] ?? '', 'project-kickoff/SKILL.md'),
      'utf8',
    );
    expect(backedUpFile).toBe('# modified locally\n');

    // Sync drift detection and repair inside an isolated repo copy
    const mockRepo = await makeTempDir('bc-mock-repo-');
    await mkdir(path.join(mockRepo, 'skills/project-kickoff'), { recursive: true });
    await writeFile(path.join(mockRepo, 'skills/project-kickoff/SKILL.md'), '# canonical\n', 'utf8');
    expect((await checkSkillSync(mockRepo)).length).toBeGreaterThan(0);
    await syncSkills({ repoRoot: mockRepo });
    expect(await checkSkillSync(mockRepo)).toEqual([]);
  });

  it('validates JSON manifests across all five target platform adapters', async () => {
    const jsonFiles = [
      'adapters/claude-code/.claude-plugin/plugin.json',
      'adapters/claude-code/.mcp.json',
      'adapters/codex/.codex-plugin/plugin.json',
      'adapters/cursor/plugin.json',
      'adapters/cursor/mcp.json',
      'adapters/antigravity/.antigravity-plugin/plugin.json',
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
      expect(entries.some((entry) => entry.includes('.tsbuildinfo'))).toBe(false);
      expect(entries.some((entry) => entry.includes('/tests/'))).toBe(false);
      expect(entries.some((entry) => entry.includes('.buildcompass') || entry.includes('.agentguardrail'))).toBe(false);
      expect(entries.some((entry) => entry.includes('.env'))).toBe(false);
    }
  });
});
