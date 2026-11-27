export type SkillHostTarget = 'claude-code' | 'codex' | 'cursor' | 'antigravity' | 'opencode';

export declare const INSTALL_TARGET_DIRS: Record<SkillHostTarget, string>;
export declare const GLOBAL_INSTALL_TARGET_DIRS: Record<SkillHostTarget, string>;
export declare const CORE_SKILLS: readonly string[];
export declare const OPTIONAL_SKILLS: readonly string[];
export declare const MANAGED_SKILLS: readonly string[];
export declare const TARGET_OVERLAP_DIRS: Record<SkillHostTarget, readonly string[]>;

export declare class SkillInstallError extends Error {
  readonly code: string;
  constructor(message: string, code?: string);
}

export interface ClassifiedSkill {
  name: string;
  tier: 'core' | 'optional';
}

export interface InstallSkillsResult {
  target: SkillHostTarget;
  scope: 'project' | 'global';
  installDir: string;
  backupDir: string | null;
  selectedSkills: string[];
  warnings: string[];
  actions: string[];
  dryRun: boolean;
}

export interface RemoveSkillsResult {
  target: SkillHostTarget;
  scope: 'project' | 'global';
  installDir: string;
  backupDir: string | null;
  removedSkills: string[];
  actions: string[];
  dryRun: boolean;
}

export interface WriteMcpConfigResult {
  target: SkillHostTarget;
  configPath: string;
  backupPath: string | null;
  status: 'created' | 'merged' | 'unchanged';
  actions: string[];
  dryRun: boolean;
}

export interface InstallHooksResult {
  target: SkillHostTarget;
  status: 'created' | 'merged' | 'unsupported';
  configPath: string | null;
  scriptPath: string | null;
  backupPath: string | null;
  actions: string[];
  dryRun: boolean;
}

export declare function listSkillDirs(sourceDir: string): Promise<string[]>;
export declare function classifySkills(skillNames: string[]): ClassifiedSkill[];
export declare function resolveBundledSkillsDir(cliPackageRoot: string): Promise<string>;
export declare function resolveBundledHookScript(cliPackageRoot: string): Promise<string>;
export declare function detectProjectHosts(projectRoot: string): Promise<SkillHostTarget[]>;
export declare function installSkillsDetailed(options: {
  skillsDir: string;
  target?: string;
  dest?: string;
  global?: boolean;
  homeDir?: string;
  dryRun?: boolean;
  backup?: boolean;
  includeOptional?: boolean;
  withAntislop?: boolean;
  skills?: string[] | null;
}): Promise<InstallSkillsResult>;
export declare function removeSkillsDetailed(options: {
  target?: string;
  dest?: string;
  global?: boolean;
  homeDir?: string;
  dryRun?: boolean;
  backup?: boolean;
}): Promise<RemoveSkillsResult>;
export declare function writeMcpConfigDetailed(options: {
  target?: string;
  projectRoot: string;
  localServerPath?: string | null;
  dryRun?: boolean;
  backup?: boolean;
}): Promise<WriteMcpConfigResult>;
export declare function installProjectHooksDetailed(options: {
  target?: string;
  projectRoot: string;
  hookScriptPath: string;
  strict?: boolean;
  dryRun?: boolean;
  backup?: boolean;
}): Promise<InstallHooksResult>;
