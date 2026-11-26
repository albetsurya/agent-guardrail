#!/usr/bin/env node
import { cp, lstat, mkdir, readdir, readFile, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CANONICAL_SKILLS_DIR = path.join(REPO_ROOT, 'skills');

export const ADAPTER_SKILL_TARGETS = [
  'adapters/claude-code/skills',
  'adapters/codex/skills',
  'adapters/cursor/skills',
  'adapters/antigravity/skills',
  'adapters/opencode/.opencode/skills',
];

export const INSTALL_TARGET_DIRS = {
  'claude-code': '.claude/skills',
  codex: '.agents/skills',
  cursor: '.cursor/skills',
  antigravity: '.agent/skills',
  opencode: '.opencode/skills',
};

async function collectFiles(dir, prefix = '') {
  const entries = await readdir(dir, { withFileTypes: true }).catch((error) => {
    if (error && error.code === 'ENOENT') return [];
    throw error;
  });
  const files = new Map();
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Refusing symlink inside skill tree: ${full}`);
    }
    if (entry.isDirectory()) {
      const nested = await collectFiles(full, rel);
      for (const [k, v] of nested) files.set(k, v);
    } else if (entry.isFile()) {
      files.set(rel, await readFile(full));
    }
  }
  return files;
}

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
  return actions;
}

export async function installSkills({ repoRoot = REPO_ROOT, target, dest, dryRun = false, backup = true } = {}) {
  if (!target || !Object.hasOwn(INSTALL_TARGET_DIRS, target)) {
    throw new Error(`Unknown target "${target ?? ''}". Choose one of: ${Object.keys(INSTALL_TARGET_DIRS).join(', ')}`);
  }
  if (!dest) {
    throw new Error('--dest <project-dir> is required.');
  }

  const resolvedDest = path.resolve(dest);
  const canonicalDest = await realpath(resolvedDest);
  const relSkillDir = INSTALL_TARGET_DIRS[target];
  const installDir = path.join(resolvedDest, relSkillDir);
  const relToDest = path.relative(resolvedDest, installDir);
  if (relToDest.startsWith('..') || path.isAbsolute(relToDest)) {
    throw new Error('Resolved skill destination escapes target project directory.');
  }

  const actions = [];
  const existingInfo = await lstat(installDir).catch((error) => {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  });

  if (existingInfo?.isSymbolicLink()) {
    throw new Error(`Refusing symlinked skill destination: ${installDir}`);
  }

  if (existingInfo && backup) {
    const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
    const backupDir = path.join(resolvedDest, '.agentguardrail-skill-backups', `${target}-${stamp}`);
    actions.push(`backup ${installDir} -> ${backupDir}`);
    if (!dryRun) {
      await mkdir(path.dirname(backupDir), { recursive: true });
      await cp(installDir, backupDir, { recursive: true });
    }
  }

  actions.push(`install ${CANONICAL_SKILLS_DIR} -> ${installDir}`);
  if (!dryRun) {
    const parentReal = await realpath(resolvedDest);
    if (parentReal !== canonicalDest) {
      throw new Error('Destination root changed unexpectedly during install.');
    }
    await rm(installDir, { recursive: true, force: true });
    await mkdir(installDir, { recursive: true });
    await cp(path.join(repoRoot, 'skills'), installDir, { recursive: true });
  }

  return actions;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = { dryRun: false, backup: true };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '--dry-run') flags.dryRun = true;
    else if (arg === '--no-backup') flags.backup = false;
    else if (arg === '--backup') flags.backup = true;
    else if (arg === '--target') flags.target = rest[++i];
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

  if (command === 'install') {
    const actions = await installSkills({
      target: flags.target,
      dest: flags.dest,
      dryRun: flags.dryRun,
      backup: flags.backup,
    });
    for (const action of actions) console.log(`${flags.dryRun ? '[dry-run] ' : ''}${action}`);
    return;
  }

  console.error(
    'Usage: node scripts/skills.mjs <check|sync|install> [--dry-run] [--target <host> --dest <dir>] [--no-backup]',
  );
  process.exitCode = 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch((error) => {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
