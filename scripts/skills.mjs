#!/usr/bin/env node
import { cp, lstat, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CORE_SKILLS,
  classifySkills,
  collectFiles,
  INSTALL_TARGET_DIRS,
  installSkillsDetailed,
  listSkillDirs,
  OPTIONAL_SKILLS,
  TARGET_OVERLAP_DIRS,
} from '../packages/cli/skills-lib.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CANONICAL_SKILLS_DIR = path.join(REPO_ROOT, 'skills');
const CLI_BUNDLED_SKILLS_DIR = path.join(REPO_ROOT, 'packages/cli/skills');

export { CORE_SKILLS, INSTALL_TARGET_DIRS, OPTIONAL_SKILLS, TARGET_OVERLAP_DIRS };

export const ADAPTER_SKILL_TARGETS = [
  'adapters/claude-code/skills',
  'adapters/codex/skills',
  'adapters/cursor/skills',
  'adapters/antigravity/skills',
  'adapters/opencode/.opencode/skills',
];

export const ADAPTER_HOOK_SCRIPT_TARGETS = [
  'adapters/antigravity/hooks/guardrail-hook.mjs',
  'adapters/claude-code/hooks/guardrail-hook.mjs',
];

export async function checkSkillSync(repoRoot = REPO_ROOT) {
  const sourceDir = path.join(repoRoot, 'skills');
  const sourceFiles = await collectFiles(sourceDir);
  if (sourceFiles.size === 0) {
    throw new Error(`No canonical skills found in ${sourceDir}`);
  }

  const diffs = [];
  for (const relTarget of ADAPTER_SKILL_TARGETS) {
    const targetDir = path.join(repoRoot, relTarget);
    const targetFiles = await collectFiles(targetDir);
    for (const [relPath, expectedBytes] of sourceFiles) {
      const actual = targetFiles.get(relPath);
      if (!actual) {
        diffs.push(`${relTarget}/${relPath}: missing`);
      } else if (!actual.equals(expectedBytes)) {
        diffs.push(`${relTarget}/${relPath}: content differs from skills/${relPath}`);
      }
    }
    for (const relPath of targetFiles.keys()) {
      if (!sourceFiles.has(relPath)) {
        diffs.push(`${relTarget}/${relPath}: extra file not present in canonical skills/`);
      }
    }
  }

  const canonicalHookPath = path.join(repoRoot, 'hooks/guardrail-hook.mjs');
  const canonicalHookBytes = await readFile(canonicalHookPath).catch(() => null);
  if (canonicalHookBytes) {
    for (const relHookTarget of ADAPTER_HOOK_SCRIPT_TARGETS) {
      const targetHookBytes = await readFile(path.join(repoRoot, relHookTarget)).catch(() => null);
      if (!targetHookBytes) {
        diffs.push(`${relHookTarget}: missing`);
      } else if (!targetHookBytes.equals(canonicalHookBytes)) {
        diffs.push(`${relHookTarget}: content differs from hooks/guardrail-hook.mjs`);
      }
    }
  }
  return diffs;
}

export async function syncSkills({ repoRoot = REPO_ROOT, dryRun = false } = {}) {
  const sourceDir = path.join(repoRoot, 'skills');
  const sourceFiles = await collectFiles(sourceDir);
  if (sourceFiles.size === 0) {
    throw new Error(`No canonical skills found in ${sourceDir}`);
  }

  const actions = [];
  for (const relTarget of ADAPTER_SKILL_TARGETS) {
    const targetDir = path.join(repoRoot, relTarget);
    actions.push(`sync ${relTarget} (${sourceFiles.size} files)`);
    if (!dryRun) {
      await rm(targetDir, { recursive: true, force: true });
      await mkdir(targetDir, { recursive: true });
      await cp(sourceDir, targetDir, { recursive: true });
    }
  }

  const canonicalHookPath = path.join(repoRoot, 'hooks/guardrail-hook.mjs');
  if (await lstat(canonicalHookPath).catch(() => null)) {
    for (const relHookTarget of ADAPTER_HOOK_SCRIPT_TARGETS) {
      const targetHookPath = path.join(repoRoot, relHookTarget);
      actions.push(`sync ${relHookTarget}`);
      if (!dryRun) {
        await mkdir(path.dirname(targetHookPath), { recursive: true });
        await cp(canonicalHookPath, targetHookPath);
      }
    }
  }
  return actions;
}

export async function bundleCliSkills({ repoRoot = REPO_ROOT, dryRun = false } = {}) {
  const sourceDir = path.join(repoRoot, 'skills');
  const destDir = path.join(repoRoot, 'packages/cli/skills');
  const hookSource = path.join(repoRoot, 'hooks/guardrail-hook.mjs');
  const hookDest = path.join(repoRoot, 'packages/cli/hooks/guardrail-hook.mjs');
  const sourceFiles = await collectFiles(sourceDir);
  if (sourceFiles.size === 0) {
    throw new Error(`No canonical skills found in ${sourceDir}`);
  }
  if (!dryRun) {
    await rm(destDir, { recursive: true, force: true });
    await mkdir(destDir, { recursive: true });
    await cp(sourceDir, destDir, { recursive: true });
    if (await lstat(hookSource).catch(() => null)) {
      await mkdir(path.dirname(hookDest), { recursive: true });
      await cp(hookSource, hookDest);
    }
  }
  return [`bundle ${sourceFiles.size} skill files -> ${destDir}`];
}

export async function installSkills({ repoRoot = REPO_ROOT, ...options } = {}) {
  const result = await installSkillsDetailed({
    skillsDir: path.join(repoRoot, 'skills'),
    ...options,
  });
  return result.actions;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = { dryRun: false, backup: true, includeOptional: false, withAntislop: false, skills: null };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '--dry-run') flags.dryRun = true;
    else if (arg === '--no-backup') flags.backup = false;
    else if (arg === '--backup') flags.backup = true;
    else if (arg === '--include-optional') flags.includeOptional = true;
    else if (arg === '--with-antislop') flags.withAntislop = true;
    else if (arg === '--skills') {
      flags.skills = (rest[++i] ?? '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    } else if (arg === '--target') flags.target = rest[++i];
    else if (arg === '--dest') flags.dest = rest[++i];
  }
  return { command, flags };
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  if (command === 'check') {
    const diffs = await checkSkillSync();
    if (diffs.length > 0) {
      console.error('Skill drift detected between skills/ and adapters/:');
      for (const diff of diffs) console.error(`- ${diff}`);
      process.exitCode = 1;
      return;
    }
    console.log(`OK: all ${ADAPTER_SKILL_TARGETS.length} adapter skill directories match skills/.`);
    return;
  }

  if (command === 'sync') {
    const actions = await syncSkills({ dryRun: flags.dryRun });
    for (const action of actions) console.log(`${flags.dryRun ? '[dry-run] ' : ''}${action}`);
    return;
  }

  if (command === 'bundle-cli') {
    const actions = await bundleCliSkills({ dryRun: flags.dryRun });
    for (const action of actions) console.log(`${flags.dryRun ? '[dry-run] ' : ''}${action}`);
    return;
  }

  if (command === 'list') {
    const available = await listSkillDirs(CANONICAL_SKILLS_DIR);
    for (const item of classifySkills(available)) {
      console.log(`${item.name} (${item.tier})`);
    }
    return;
  }

  if (command === 'install') {
    const actions = await installSkills({
      target: flags.target,
      dest: flags.dest,
      dryRun: flags.dryRun,
      backup: flags.backup,
      includeOptional: flags.includeOptional,
      withAntislop: flags.withAntislop,
      skills: flags.skills,
    });
    for (const action of actions) console.log(`${flags.dryRun ? '[dry-run] ' : ''}${action}`);
    return;
  }

  console.error(
    `Usage: node scripts/skills.mjs <check|sync|bundle-cli|list|install> [--dry-run] [--target <host> --dest <dir>] [--with-antislop|--include-optional|--skills <a,b>] [--no-backup] (cli bundle: ${CLI_BUNDLED_SKILLS_DIR})`,
  );
  process.exitCode = 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch((error) => {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
