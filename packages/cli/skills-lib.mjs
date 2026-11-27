import { cp, lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const INSTALL_TARGET_DIRS = {
  'claude-code': '.claude/skills',
  codex: '.agents/skills',
  cursor: '.cursor/skills',
  antigravity: '.agent/skills',
  opencode: '.opencode/skills',
};

export const GLOBAL_INSTALL_TARGET_DIRS = {
  'claude-code': '.claude/skills',
  codex: '.agents/skills',
  cursor: '.cursor/skills',
  antigravity: '.gemini/config/skills',
  opencode: '.config/opencode/skills',
};

export const CORE_SKILLS = ['project-kickoff', 'scope-change-review', 'stay-on-track', 'verify-and-handoff'];
export const OPTIONAL_SKILLS = ['anti-slop-code', 'anti-slop-copywriting', 'anti-slop-ui', 'anti-slop-human'];
export const MANAGED_SKILLS = [...CORE_SKILLS, ...OPTIONAL_SKILLS];

// Secondary project skill directories scanned by some hosts, used to warn about duplicate installs.
export const TARGET_OVERLAP_DIRS = {
  'claude-code': [],
  codex: ['.codex/skills'],
  cursor: [],
  antigravity: ['.agents/skills'],
  opencode: ['.claude/skills', '.agents/skills'],
};

const HOST_DETECTION_PATHS = {
  'claude-code': ['.claude', '.mcp.json'],
  codex: ['.codex', '.agents/skills'],
  cursor: ['.cursor'],
  antigravity: ['.agent', '.antigravity-plugin'],
  opencode: ['.opencode', 'opencode.json', 'opencode.jsonc'],
};

const HOST_MCP_CONFIG_PATHS = {
  'claude-code': '.mcp.json',
  codex: '.codex/config.toml',
  cursor: '.cursor/mcp.json',
  antigravity: 'mcp_config.json',
  opencode: 'opencode.json',
};

export class SkillInstallError extends Error {
  constructor(message, code = 'VALIDATION_ERROR') {
    super(message);
    this.name = 'SkillInstallError';
    this.code = code;
  }
}

export async function collectFiles(dir, prefix = '') {
  const entries = await readdir(dir, { withFileTypes: true }).catch((error) => {
    if (error && error.code === 'ENOENT') return [];
    throw error;
  });
  const files = new Map();
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      throw new SkillInstallError(`Refusing symlink inside skill tree: ${full}`, 'INVALID_STATE');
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

export async function listSkillDirs(sourceDir) {
  const entries = await readdir(sourceDir, { withFileTypes: true }).catch((error) => {
    if (error && error.code === 'ENOENT') return [];
    throw error;
  });
  return entries
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

export function classifySkills(skillNames) {
  const optionalSet = new Set(OPTIONAL_SKILLS);
  return skillNames.map((name) => ({
    name,
    tier: optionalSet.has(name) ? 'optional' : 'core',
  }));
}

export function resolveSelectedSkills(
  availableSkills,
  { includeOptional = false, withAntislop = false, skills = null } = {},
) {
  const availableSet = new Set(availableSkills);
  if (skills !== null) {
    if (!Array.isArray(skills) || skills.length === 0) {
      throw new SkillInstallError('--skills requires at least one comma-separated skill name.');
    }
    const selected = [];
    for (const rawName of skills) {
      const skillName = rawName.trim();
      if (!skillName || skillName.includes('/') || skillName.includes('\\') || skillName.includes('..')) {
        throw new SkillInstallError(`Invalid skill name: "${rawName}".`);
      }
      if (!availableSet.has(skillName)) {
        throw new SkillInstallError(`Unknown skill "${skillName}". Available skills: ${availableSkills.join(', ')}`);
      }
      if (!selected.includes(skillName)) selected.push(skillName);
    }
    return selected;
  }

  if (includeOptional || withAntislop) {
    return availableSkills;
  }

  const optionalSet = new Set(OPTIONAL_SKILLS);
  return availableSkills.filter((skillName) => !optionalSet.has(skillName));
}

export async function resolveBundledSkillsDir(cliPackageRoot) {
  const workspaceMarker = path.resolve(cliPackageRoot, '..', '..', 'pnpm-workspace.yaml');
  const inMonorepo = Boolean(await lstat(workspaceMarker).catch(() => null));
  const monorepoSkills = path.resolve(cliPackageRoot, '..', '..', 'skills');
  if (inMonorepo && (await listSkillDirs(monorepoSkills)).length > 0) {
    return monorepoSkills;
  }
  const bundled = path.join(cliPackageRoot, 'skills');
  if ((await listSkillDirs(bundled)).length > 0) {
    return bundled;
  }
  throw new SkillInstallError('Unable to locate canonical skills directory.', 'INVALID_STATE');
}

export async function resolveBundledHookScript(cliPackageRoot) {
  const workspaceMarker = path.resolve(cliPackageRoot, '..', '..', 'pnpm-workspace.yaml');
  const inMonorepo = Boolean(await lstat(workspaceMarker).catch(() => null));
  const monorepoHook = path.resolve(cliPackageRoot, '..', '..', 'hooks', 'guardrail-hook.mjs');
  if (inMonorepo && (await lstat(monorepoHook).catch(() => null))) {
    return monorepoHook;
  }
  const bundledHook = path.join(cliPackageRoot, 'hooks', 'guardrail-hook.mjs');
  if (await lstat(bundledHook).catch(() => null)) {
    return bundledHook;
  }
  throw new SkillInstallError('Unable to locate bundled guardrail-hook.mjs script.', 'INVALID_STATE');
}

export async function detectProjectHosts(projectRoot) {
  const resolvedRoot = path.resolve(projectRoot);
  const detected = [];
  for (const [host, markers] of Object.entries(HOST_DETECTION_PATHS)) {
    for (const relMarker of markers) {
      const info = await lstat(path.join(resolvedRoot, relMarker)).catch(() => null);
      if (info) {
        detected.push(host);
        break;
      }
    }
  }
  return detected;
}

async function resolveSafeTargetPath(resolvedRoot, relTarget) {
  const targetPath = path.join(resolvedRoot, relTarget);
  const rel = path.relative(resolvedRoot, targetPath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new SkillInstallError('Resolved target path escapes project directory.', 'PATH_OUTSIDE_PROJECT');
  }

  // Reject symlinks along existing parent segments and the leaf path.
  const segments = rel.split(path.sep).filter(Boolean);
  let cursor = resolvedRoot;
  for (const segment of segments) {
    cursor = path.join(cursor, segment);
    const info = await lstat(cursor).catch((error) => {
      if (error && error.code === 'ENOENT') return null;
      throw error;
    });
    if (info?.isSymbolicLink()) {
      throw new SkillInstallError(`Refusing symlinked path: ${cursor}`, 'PATH_OUTSIDE_PROJECT');
    }
  }
  return targetPath;
}

async function backupExistingManagedSkills(installDir, resolvedDest, target, stamp, dryRun) {
  const existingDirs = await listSkillDirs(installDir);
  const managedSet = new Set(MANAGED_SKILLS);
  const managedPresent = existingDirs.filter((name) => managedSet.has(name));
  if (managedPresent.length === 0) return null;

  const backupDir = path.join(resolvedDest, '.agentguardrail-skill-backups', `${target}-${stamp}`);
  if (!dryRun) {
    await mkdir(backupDir, { recursive: true });
    for (const skillName of managedPresent) {
      await cp(path.join(installDir, skillName), path.join(backupDir, skillName), { recursive: true });
    }
  }
  return backupDir;
}

export async function installSkillsDetailed({
  skillsDir,
  target,
  dest,
  global = false,
  homeDir = os.homedir(),
  dryRun = false,
  backup = true,
  includeOptional = false,
  withAntislop = false,
  skills = null,
}) {
  if (!target || !Object.hasOwn(INSTALL_TARGET_DIRS, target)) {
    throw new SkillInstallError(
      `Unknown target "${target ?? ''}". Choose one of: ${Object.keys(INSTALL_TARGET_DIRS).join(', ')}`,
    );
  }
  const baseDir = global ? homeDir : dest;
  if (!baseDir) {
    throw new SkillInstallError('--dest <project-dir> is required.');
  }

  const availableSkills = await listSkillDirs(skillsDir);
  if (availableSkills.length === 0) {
    throw new SkillInstallError(`No canonical skills found in ${skillsDir}`, 'INVALID_STATE');
  }
  const selectedSkills = resolveSelectedSkills(availableSkills, { includeOptional, withAntislop, skills });

  const resolvedDest = path.resolve(baseDir);
  const canonicalDest = await realpath(resolvedDest);
  const relSkillDir = global ? GLOBAL_INSTALL_TARGET_DIRS[target] : INSTALL_TARGET_DIRS[target];
  const installDir = await resolveSafeTargetPath(resolvedDest, relSkillDir);

  const warnings = [];
  const actions = [];
  if (!global) {
    for (const overlapRelDir of TARGET_OVERLAP_DIRS[target] ?? []) {
      if (overlapRelDir === relSkillDir) continue;
      const overlapPath = path.join(resolvedDest, overlapRelDir);
      const overlapInfo = await lstat(overlapPath).catch(() => null);
      if (overlapInfo) {
        const warning = `warning: ${target} also reads ${overlapRelDir}; avoid installing duplicate skills there`;
        warnings.push(warning);
        actions.push(warning);
      }
    }
  }

  const existingInfo = await lstat(installDir).catch((error) => {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  });

  let backupDir = null;
  if (existingInfo && backup) {
    const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
    backupDir = await backupExistingManagedSkills(installDir, resolvedDest, target, stamp, dryRun);
    if (backupDir) {
      actions.push(`backup ${installDir} -> ${backupDir}`);
    }
  }

  actions.push(`install [${selectedSkills.join(', ')}] from ${skillsDir} -> ${installDir}`);
  if (!dryRun) {
    const parentReal = await realpath(resolvedDest);
    if (parentReal !== canonicalDest) {
      throw new SkillInstallError('Destination root changed unexpectedly during install.', 'PATH_OUTSIDE_PROJECT');
    }
    await mkdir(installDir, { recursive: true });
    // Remove only AgentGuardrail-managed skill folders so unrelated user skills remain intact.
    for (const managedName of MANAGED_SKILLS) {
      await rm(path.join(installDir, managedName), { recursive: true, force: true });
    }
    for (const skillName of selectedSkills) {
      const skillSource = path.join(skillsDir, skillName);
      await collectFiles(skillSource);
      await cp(skillSource, path.join(installDir, skillName), { recursive: true });
    }
  }

  return {
    target,
    scope: global ? 'global' : 'project',
    installDir,
    backupDir,
    selectedSkills,
    warnings,
    actions,
    dryRun,
  };
}

export async function removeSkillsDetailed({
  target,
  dest,
  global = false,
  homeDir = os.homedir(),
  dryRun = false,
  backup = true,
}) {
  if (!target || !Object.hasOwn(INSTALL_TARGET_DIRS, target)) {
    throw new SkillInstallError(
      `Unknown target "${target ?? ''}". Choose one of: ${Object.keys(INSTALL_TARGET_DIRS).join(', ')}`,
    );
  }
  const baseDir = global ? homeDir : dest;
  if (!baseDir) {
    throw new SkillInstallError('--dest <project-dir> is required.');
  }

  const resolvedDest = path.resolve(baseDir);
  const canonicalDest = await realpath(resolvedDest);
  const relSkillDir = global ? GLOBAL_INSTALL_TARGET_DIRS[target] : INSTALL_TARGET_DIRS[target];
  const installDir = await resolveSafeTargetPath(resolvedDest, relSkillDir);

  const existingDirs = await listSkillDirs(installDir);
  const managedSet = new Set(MANAGED_SKILLS);
  const removedSkills = existingDirs.filter((name) => managedSet.has(name));
  const actions = [];

  if (removedSkills.length === 0) {
    actions.push(`no AgentGuardrail skills found in ${installDir}`);
    return {
      target,
      scope: global ? 'global' : 'project',
      installDir,
      backupDir: null,
      removedSkills: [],
      actions,
      dryRun,
    };
  }

  let backupDir = null;
  if (backup) {
    const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
    backupDir = await backupExistingManagedSkills(installDir, resolvedDest, `${target}-remove`, stamp, dryRun);
    if (backupDir) {
      actions.push(`backup ${installDir} -> ${backupDir}`);
    }
  }

  actions.push(`remove [${removedSkills.join(', ')}] from ${installDir}`);
  if (!dryRun) {
    const parentReal = await realpath(resolvedDest);
    if (parentReal !== canonicalDest) {
      throw new SkillInstallError('Destination root changed unexpectedly during remove.', 'PATH_OUTSIDE_PROJECT');
    }
    for (const skillName of removedSkills) {
      await rm(path.join(installDir, skillName), { recursive: true, force: true });
    }
  }

  return { target, scope: global ? 'global' : 'project', installDir, backupDir, removedSkills, actions, dryRun };
}

export async function writeMcpConfigDetailed({
  target,
  projectRoot,
  localServerPath = null,
  dryRun = false,
  backup = true,
}) {
  if (!target || !Object.hasOwn(HOST_MCP_CONFIG_PATHS, target)) {
    throw new SkillInstallError(
      `Unknown target "${target ?? ''}". Choose one of: ${Object.keys(HOST_MCP_CONFIG_PATHS).join(', ')}`,
    );
  }

  const resolvedRoot = path.resolve(projectRoot);
  const canonicalRoot = await realpath(resolvedRoot);
  const relConfigPath = HOST_MCP_CONFIG_PATHS[target];
  const configPath = await resolveSafeTargetPath(resolvedRoot, relConfigPath);
  const existingInfo = await lstat(configPath).catch((error) => {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  });

  const command = localServerPath ? 'node' : 'npx';
  const args = localServerPath ? [localServerPath] : ['-y', '@agent-guardrail/mcp-server'];
  const actions = [];
  let backupPath = null;
  const status = existingInfo ? 'merged' : 'created';
  let nextContent = '';

  if (target === 'codex') {
    const existingRaw = existingInfo ? await readFile(configPath, 'utf8') : '';
    if (existingInfo && /^\[mcp_servers\.agent_guardrail\]/m.test(existingRaw)) {
      actions.push(`unchanged ${configPath} (agent_guardrail already configured)`);
      return { target, configPath, backupPath: null, status: 'unchanged', actions, dryRun };
    }
    const block = [
      '[mcp_servers.agent_guardrail]',
      `command = ${JSON.stringify(command)}`,
      `args = [${args.map((arg) => JSON.stringify(arg)).join(', ')}]`,
      `cwd = ${JSON.stringify(resolvedRoot)}`,
      '',
      '[mcp_servers.agent_guardrail.env]',
      `AGENT_GUARDRAIL_ROOT = ${JSON.stringify(resolvedRoot)}`,
      '',
    ].join('\n');
    nextContent = existingRaw ? `${existingRaw.trimEnd()}\n\n${block}` : block;
  } else {
    let doc = {};
    if (existingInfo) {
      const existingRaw = await readFile(configPath, 'utf8');
      try {
        const parsed = JSON.parse(existingRaw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Root JSON value must be an object.');
        }
        doc = parsed;
      } catch (error) {
        throw new SkillInstallError(
          `Cannot merge MCP config because ${relConfigPath} is not valid JSON object (${error instanceof Error ? error.message : String(error)}).`,
          'CORRUPT_PROJECT_STATE',
        );
      }
    }

    if (target === 'opencode') {
      const existingMcp = doc.mcp && typeof doc.mcp === 'object' && !Array.isArray(doc.mcp) ? doc.mcp : {};
      const existingServers =
        existingMcp.servers && typeof existingMcp.servers === 'object' && !Array.isArray(existingMcp.servers)
          ? existingMcp.servers
          : {};
      doc = {
        $schema: 'https://opencode.ai/config.json',
        ...doc,
        mcp: {
          ...existingMcp,
          servers: {
            ...existingServers,
            'agent-guardrail': {
              type: 'local',
              command: [command, ...args],
              cwd: resolvedRoot,
              environment: { AGENT_GUARDRAIL_ROOT: resolvedRoot },
            },
          },
        },
      };
    } else {
      const existingServers =
        doc.mcpServers && typeof doc.mcpServers === 'object' && !Array.isArray(doc.mcpServers) ? doc.mcpServers : {};
      doc = {
        ...doc,
        mcpServers: {
          ...existingServers,
          'agent-guardrail': {
            command,
            args,
            env: {
              AGENT_GUARDRAIL_ROOT: resolvedRoot,
            },
          },
        },
      };
    }
    nextContent = `${JSON.stringify(doc, null, 2)}\n`;
  }

  if (existingInfo && backup) {
    const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
    backupPath = path.join(
      resolvedRoot,
      '.agentguardrail-skill-backups',
      `${target}-mcp-${stamp}-${path.basename(configPath)}`,
    );
    actions.push(`backup ${configPath} -> ${backupPath}`);
    if (!dryRun) {
      await mkdir(path.dirname(backupPath), { recursive: true });
      await cp(configPath, backupPath);
    }
  }

  actions.push(`${status} MCP config -> ${configPath}`);
  if (!dryRun) {
    const parentReal = await realpath(resolvedRoot);
    if (parentReal !== canonicalRoot) {
      throw new SkillInstallError('Project root changed unexpectedly during MCP setup.', 'PATH_OUTSIDE_PROJECT');
    }
    await mkdir(path.dirname(configPath), { recursive: true });
    await writeFile(configPath, nextContent, 'utf8');
  }

  return { target, configPath, backupPath, status, actions, dryRun };
}

export async function installProjectHooksDetailed({
  target,
  projectRoot,
  hookScriptPath,
  strict = false,
  dryRun = false,
  backup = true,
}) {
  if (!target || !Object.hasOwn(INSTALL_TARGET_DIRS, target)) {
    throw new SkillInstallError(
      `Unknown target "${target ?? ''}". Choose one of: ${Object.keys(INSTALL_TARGET_DIRS).join(', ')}`,
    );
  }
  if (target !== 'antigravity' && target !== 'claude-code') {
    return {
      target,
      status: 'unsupported',
      configPath: null,
      scriptPath: null,
      backupPath: null,
      actions: [`skipped hooks for ${target} (host-native hook install supports antigravity and claude-code)`],
      dryRun,
    };
  }

  const resolvedRoot = path.resolve(projectRoot);
  const canonicalRoot = await realpath(resolvedRoot);
  const strictFlag = strict ? ' --strict' : '';

  const isAntigravity = target === 'antigravity';
  const relConfigPath = isAntigravity ? '.agents/hooks.json' : '.claude/settings.json';
  const relScriptPath = isAntigravity ? '.agents/hooks/guardrail-hook.mjs' : '.claude/hooks/guardrail-hook.mjs';
  const configPath = await resolveSafeTargetPath(resolvedRoot, relConfigPath);
  const scriptDestPath = await resolveSafeTargetPath(resolvedRoot, relScriptPath);
  const existingInfo = await lstat(configPath).catch((error) => {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  });

  let doc = {};
  if (existingInfo) {
    const existingRaw = await readFile(configPath, 'utf8');
    try {
      const parsed = JSON.parse(existingRaw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Root JSON value must be an object.');
      }
      doc = parsed;
    } catch (error) {
      throw new SkillInstallError(
        `Cannot merge hooks because ${relConfigPath} is not valid JSON object (${error instanceof Error ? error.message : String(error)}).`,
        'CORRUPT_PROJECT_STATE',
      );
    }
  }

  if (isAntigravity) {
    doc = {
      ...doc,
      'agent-guardrail': {
        SessionStart: [
          {
            type: 'command',
            command: `node .agents/hooks/guardrail-hook.mjs --host antigravity --event session${strictFlag}`,
            timeout: 5,
          },
        ],
        PreToolUse: [
          {
            matcher: 'write_file|edit_file|write_to_file|replace_file_content',
            hooks: [
              {
                type: 'command',
                command: `node .agents/hooks/guardrail-hook.mjs --host antigravity --event pre-write${strictFlag}`,
                timeout: 5,
              },
            ],
          },
        ],
        Stop: [
          {
            type: 'command',
            command: `node .agents/hooks/guardrail-hook.mjs --host antigravity --event stop${strictFlag}`,
            timeout: 5,
          },
        ],
      },
    };
  } else {
    const existingHooks = doc.hooks && typeof doc.hooks === 'object' && !Array.isArray(doc.hooks) ? doc.hooks : {};
    const filterExisting = (entries) =>
      Array.isArray(entries) ? entries.filter((item) => !JSON.stringify(item).includes('guardrail-hook.mjs')) : [];
    doc = {
      ...doc,
      hooks: {
        ...existingHooks,
        SessionStart: [
          ...filterExisting(existingHooks.SessionStart),
          {
            hooks: [
              {
                type: 'command',
                command: `node .claude/hooks/guardrail-hook.mjs --host claude-code --event session${strictFlag}`,
                timeout: 5,
              },
            ],
          },
        ],
        PreToolUse: [
          ...filterExisting(existingHooks.PreToolUse),
          {
            matcher: 'Write|Edit',
            hooks: [
              {
                type: 'command',
                command: `node .claude/hooks/guardrail-hook.mjs --host claude-code --event pre-write${strictFlag}`,
                timeout: 5,
              },
            ],
          },
        ],
        Stop: [
          ...filterExisting(existingHooks.Stop),
          {
            hooks: [
              {
                type: 'command',
                command: `node .claude/hooks/guardrail-hook.mjs --host claude-code --event stop${strictFlag}`,
                timeout: 5,
              },
            ],
          },
        ],
      },
    };
  }

  const actions = [];
  let backupPath = null;
  const status = existingInfo ? 'merged' : 'created';
  if (existingInfo && backup) {
    const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
    backupPath = path.join(
      resolvedRoot,
      '.agentguardrail-skill-backups',
      `${target}-hooks-${stamp}-${path.basename(configPath)}`,
    );
    actions.push(`backup ${configPath} -> ${backupPath}`);
    if (!dryRun) {
      await mkdir(path.dirname(backupPath), { recursive: true });
      await cp(configPath, backupPath);
    }
  }

  actions.push(`install hook script -> ${scriptDestPath}`);
  actions.push(`${status} hook config -> ${configPath}`);
  if (!dryRun) {
    const parentReal = await realpath(resolvedRoot);
    if (parentReal !== canonicalRoot) {
      throw new SkillInstallError('Project root changed unexpectedly during hook setup.', 'PATH_OUTSIDE_PROJECT');
    }
    await mkdir(path.dirname(scriptDestPath), { recursive: true });
    await cp(hookScriptPath, scriptDestPath);
    await mkdir(path.dirname(configPath), { recursive: true });
    await writeFile(configPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
  }

  return {
    target,
    status,
    configPath,
    scriptPath: scriptDestPath,
    backupPath,
    actions,
    dryRun,
  };
}
