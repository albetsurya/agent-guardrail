import path from 'node:path';
import { stdin as defaultInput, stdout as defaultOutput } from 'node:process';
import { fileURLToPath } from 'node:url';
import { GuardrailError, type GuardrailErrorCode, ValidationError } from '@agent-guardrail/core';
import {
  type ClassifiedSkill,
  classifySkills,
  detectProjectHosts,
  INSTALL_TARGET_DIRS,
  type InstallHooksResult,
  type InstallSkillsResult,
  installProjectHooksDetailed,
  installSkillsDetailed,
  listSkillDirs,
  type RemoveSkillsResult,
  removeSkillsDetailed,
  resolveBundledHookScript,
  resolveBundledSkillsDir,
  type SkillHostTarget,
  SkillInstallError,
  type WriteMcpConfigResult,
  writeMcpConfigDetailed,
} from '#skills-lib';
import { createLinePrompter, type InteractiveStreams } from './interactive.js';

const CLI_PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const VALID_ERROR_CODES = new Set<GuardrailErrorCode>([
  'PROJECT_NOT_INITIALIZED',
  'INVALID_STATE',
  'VALIDATION_ERROR',
  'REVISION_CONFLICT',
  'DEPENDENCY_CYCLE',
  'APPROVAL_REQUIRED',
  'VERIFICATION_REQUIRED',
  'EVIDENCE_NOT_FOUND',
  'PATH_OUTSIDE_PROJECT',
  'CORRUPT_PROJECT_STATE',
  'LOCK_TIMEOUT',
]);

function mapSkillError(error: unknown): never {
  if (error instanceof SkillInstallError) {
    const code: GuardrailErrorCode = VALID_ERROR_CODES.has(error.code as GuardrailErrorCode)
      ? (error.code as GuardrailErrorCode)
      : 'VALIDATION_ERROR';
    throw new GuardrailError(error.message, code);
  }
  throw error;
}

function parseTargets(rawTargets: string[]): SkillHostTarget[] {
  const parsed: SkillHostTarget[] = [];
  for (const raw of rawTargets) {
    const target = raw.trim() as SkillHostTarget;
    if (!target) continue;
    if (!Object.hasOwn(INSTALL_TARGET_DIRS, target)) {
      throw new ValidationError(
        `Unknown target "${target}". Choose from: ${Object.keys(INSTALL_TARGET_DIRS).join(', ')}`,
      );
    }
    if (!parsed.includes(target)) parsed.push(target);
  }
  if (parsed.length === 0) {
    throw new ValidationError(`At least one target host is required (${Object.keys(INSTALL_TARGET_DIRS).join(', ')}).`);
  }
  return parsed;
}

/** Lists canonical and optional skills bundled with the CLI package. */
export async function listCliSkills(): Promise<ClassifiedSkill[]> {
  try {
    const skillsDir = await resolveBundledSkillsDir(CLI_PACKAGE_ROOT);
    const names = await listSkillDirs(skillsDir);
    return classifySkills(names);
  } catch (error) {
    mapSkillError(error);
  }
}

/** Installs canonical (and optional opt-in) skills into a target project or global user directory. */
export async function installCliSkills(options: {
  target?: string;
  dest: string;
  global?: boolean;
  homeDir?: string;
  dryRun?: boolean;
  backup?: boolean;
  includeOptional?: boolean;
  withAntislop?: boolean;
  skills?: string[] | null;
}): Promise<InstallSkillsResult> {
  try {
    const skillsDir = await resolveBundledSkillsDir(CLI_PACKAGE_ROOT);
    return await installSkillsDetailed({
      skillsDir,
      ...options,
    });
  } catch (error) {
    mapSkillError(error);
  }
}

/** Removes AgentGuardrail-managed skills from a target directory without deleting third-party skills. */
export async function removeCliSkills(options: {
  target?: string;
  dest: string;
  global?: boolean;
  homeDir?: string;
  dryRun?: boolean;
  backup?: boolean;
}): Promise<RemoveSkillsResult> {
  try {
    return await removeSkillsDetailed(options);
  } catch (error) {
    mapSkillError(error);
  }
}

export function formatSkillList(items: ClassifiedSkill[]): string {
  return items.map((item) => `${item.name} (${item.tier})`).join('\n');
}

export function formatSkillInstallResult(result: InstallSkillsResult): string {
  const prefix = result.dryRun ? '[dry-run] ' : '';
  return result.actions.map((action) => `${prefix}${action}`).join('\n');
}

export function formatSkillRemoveResult(result: RemoveSkillsResult): string {
  const prefix = result.dryRun ? '[dry-run] ' : '';
  return result.actions.map((action) => `${prefix}${action}`).join('\n');
}

export interface SetupResult {
  projectRoot: string;
  scope: 'project' | 'global';
  detectedHosts: SkillHostTarget[];
  targets: SkillHostTarget[];
  withAntislop: boolean;
  writeMcp: boolean;
  withHooks: boolean;
  strictHooks: boolean;
  dryRun: boolean;
  skillResults: InstallSkillsResult[];
  mcpResults: WriteMcpConfigResult[];
  hookResults: InstallHooksResult[];
  actions: string[];
}

export function formatSetupResult(result: SetupResult): string {
  const prefix = result.dryRun ? '[dry-run] ' : '';
  return [
    `Scope: ${result.scope}`,
    `Detected hosts: ${result.detectedHosts.length > 0 ? result.detectedHosts.join(', ') : 'none'}`,
    `Targets: ${result.targets.join(', ')}`,
    ...result.actions.map((action) => `${prefix}${action}`),
  ].join('\n');
}

/** Runs one-command host detection, skill installation/update, and safe MCP config merging. */
export async function runProjectSetup(options: {
  projectRoot: string;
  targets?: string[] | null;
  global?: boolean;
  homeDir?: string;
  yes?: boolean;
  withAntislop?: boolean;
  includeOptional?: boolean;
  writeMcp?: boolean;
  withHooks?: boolean;
  strictHooks?: boolean;
  localServerPath?: string;
  dryRun?: boolean;
  backup?: boolean;
  streams?: InteractiveStreams;
}): Promise<SetupResult> {
  try {
    const resolvedRoot = path.resolve(options.projectRoot);
    const isGlobal = Boolean(options.global);
    const detectedHosts = await detectProjectHosts(resolvedRoot);
    let selectedTargets: SkillHostTarget[] = [];
    let withAntislop = Boolean(options.withAntislop || options.includeOptional);
    let writeMcp = isGlobal ? false : (options.writeMcp ?? true);
    const withHooks = !isGlobal && Boolean(options.withHooks);
    const strictHooks = Boolean(options.strictHooks);

    const hasExplicitTargets = Array.isArray(options.targets) && options.targets.length > 0;
    const input = options.streams?.input ?? defaultInput;
    const output = options.streams?.output ?? defaultOutput;
    const canPrompt = !options.yes && !hasExplicitTargets && (Boolean(options.streams?.input) || Boolean(input.isTTY));

    if (hasExplicitTargets) {
      selectedTargets = parseTargets(options.targets ?? []);
    } else if (canPrompt) {
      const prompter = createLinePrompter(input, output);
      try {
        const defaultTargets = detectedHosts.length > 0 ? detectedHosts.join(', ') : 'claude-code';
        output.write(
          `Available hosts: ${Object.keys(INSTALL_TARGET_DIRS).join(', ')} (detected: ${detectedHosts.length > 0 ? detectedHosts.join(', ') : 'none'})\n`,
        );
        const hostAnswer = (await prompter.ask(`1. Target host(s), comma-separated [${defaultTargets}]: `)).trim();
        selectedTargets = parseTargets((hostAnswer || defaultTargets).split(','));

        if (options.withAntislop === undefined && options.includeOptional === undefined) {
          const antiSlopAnswer = (
            await prompter.ask('2. Include optional Anti-Slop quality skills (code, copywriting, UI, a11y)? [y/N]: ')
          )
            .trim()
            .toLowerCase();
          withAntislop = antiSlopAnswer === 'y' || antiSlopAnswer === 'yes';
        }

        if (!isGlobal && options.writeMcp === undefined) {
          const mcpAnswer = (await prompter.ask('3. Write/merge MCP server configuration safely? [Y/n]: '))
            .trim()
            .toLowerCase();
          writeMcp = mcpAnswer !== 'n' && mcpAnswer !== 'no';
        }
      } finally {
        prompter.close();
      }
    } else if (detectedHosts.length > 0) {
      selectedTargets = detectedHosts;
    } else {
      throw new ValidationError(
        `No AI host directories detected in ${resolvedRoot}. Re-run interactively or pass --target <hosts>.`,
      );
    }

    const skillsDir = await resolveBundledSkillsDir(CLI_PACKAGE_ROOT);
    const hookScriptPath = withHooks ? await resolveBundledHookScript(CLI_PACKAGE_ROOT) : null;
    const skillResults: InstallSkillsResult[] = [];
    const mcpResults: WriteMcpConfigResult[] = [];
    const hookResults: InstallHooksResult[] = [];
    const actions: string[] = [];

    for (const target of selectedTargets) {
      const skillRes = await installSkillsDetailed({
        skillsDir,
        target,
        dest: resolvedRoot,
        global: isGlobal,
        ...(options.homeDir === undefined ? {} : { homeDir: options.homeDir }),
        dryRun: Boolean(options.dryRun),
        backup: options.backup !== false,
        withAntislop,
      });
      skillResults.push(skillRes);
      actions.push(...skillRes.actions);

      if (writeMcp && !isGlobal) {
        const mcpRes = await writeMcpConfigDetailed({
          target,
          projectRoot: resolvedRoot,
          localServerPath: options.localServerPath ?? null,
          dryRun: Boolean(options.dryRun),
          backup: options.backup !== false,
        });
        mcpResults.push(mcpRes);
        actions.push(...mcpRes.actions);
      }

      if (withHooks && hookScriptPath) {
        const hookRes = await installProjectHooksDetailed({
          target,
          projectRoot: resolvedRoot,
          hookScriptPath,
          strict: strictHooks,
          dryRun: Boolean(options.dryRun),
          backup: options.backup !== false,
        });
        hookResults.push(hookRes);
        actions.push(...hookRes.actions);
      }
    }

    return {
      projectRoot: resolvedRoot,
      scope: isGlobal ? 'global' : 'project',
      detectedHosts,
      targets: selectedTargets,
      withAntislop,
      writeMcp,
      withHooks,
      strictHooks,
      dryRun: Boolean(options.dryRun),
      skillResults,
      mcpResults,
      hookResults,
      actions,
    };
  } catch (error) {
    mapSkillError(error);
  }
}

export interface McpConfigOutput {
  target: SkillHostTarget;
  format: 'json' | 'toml';
  configPathHint: string;
  content: string;
}

const HOST_CONFIG_HINTS: Record<SkillHostTarget, string> = {
  'claude-code': '.mcp.json',
  codex: '.codex/config.toml or ~/.codex/config.toml',
  cursor: '.cursor/mcp.json',
  antigravity: 'mcp_config.json',
  opencode: 'opencode.json',
};

/** Generates host-specific MCP server configuration snippets for a target project root. */
export function buildMcpConfig(options: {
  target?: string;
  projectRoot: string;
  localServerPath?: string;
}): McpConfigOutput {
  const target = options.target as SkillHostTarget | undefined;
  if (!target || !Object.hasOwn(INSTALL_TARGET_DIRS, target)) {
    throw new ValidationError(
      `Unknown target "${options.target ?? ''}". Choose one of: ${Object.keys(INSTALL_TARGET_DIRS).join(', ')}`,
    );
  }

  const command = options.localServerPath ? 'node' : 'npx';
  const args = options.localServerPath ? [options.localServerPath] : ['-y', '@agent-guardrail/mcp-server'];
  const root = path.resolve(options.projectRoot);

  if (target === 'codex') {
    const toml = [
      '[mcp_servers.agent_guardrail]',
      `command = ${JSON.stringify(command)}`,
      `args = [${args.map((arg) => JSON.stringify(arg)).join(', ')}]`,
      `cwd = ${JSON.stringify(root)}`,
      '',
      '[mcp_servers.agent_guardrail.env]',
      `AGENT_GUARDRAIL_ROOT = ${JSON.stringify(root)}`,
    ].join('\n');
    return { target, format: 'toml', configPathHint: HOST_CONFIG_HINTS[target], content: toml };
  }

  if (target === 'opencode') {
    const payload = {
      $schema: 'https://opencode.ai/config.json',
      mcp: {
        servers: {
          'agent-guardrail': {
            type: 'local',
            command: [command, ...args],
            cwd: root,
            environment: { AGENT_GUARDRAIL_ROOT: root },
          },
        },
      },
    };
    return {
      target,
      format: 'json',
      configPathHint: HOST_CONFIG_HINTS[target],
      content: JSON.stringify(payload, null, 2),
    };
  }

  const payload = {
    mcpServers: {
      'agent-guardrail': {
        command,
        args,
        env: {
          AGENT_GUARDRAIL_ROOT: root,
        },
      },
    },
  };
  return {
    target,
    format: 'json',
    configPathHint: HOST_CONFIG_HINTS[target],
    content: JSON.stringify(payload, null, 2),
  };
}
