import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { StorageEngine } from '../storage.js';

export interface ProjectInventory {
  project_root: string;
  guardrail_initialized: boolean;
  detected_stacks: string[];
  manifests: string[];
  top_level_dirs: string[];
  entry_points: string[];
  package_summary?: {
    name?: string;
    package_manager?: string;
    scripts: string[];
    workspaces?: string[];
  };
}

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  '.turbo',
  '.agentguardrail',
  '.agentguardrail-skill-backups',
]);

const MANIFEST_STACKS: Record<string, string> = {
  'package.json': 'nodejs',
  'tsconfig.json': 'typescript',
  'pnpm-workspace.yaml': 'pnpm-workspaces',
  'pyproject.toml': 'python',
  'requirements.txt': 'python',
  'go.mod': 'go',
  'Cargo.toml': 'rust',
  Dockerfile: 'docker',
};

const ENTRY_CANDIDATES = [
  'src/index.ts',
  'src/index.js',
  'src/main.ts',
  'src/app.ts',
  'packages/core/src/index.ts',
  'packages/cli/src/index.ts',
  'packages/mcp-server/src/index.ts',
  'README.md',
];

async function safeExists(targetPath: string): Promise<boolean> {
  const info = await lstat(targetPath).catch(() => null);
  return Boolean(info && !info.isSymbolicLink());
}

/** Scans the workspace read-only to summarize manifests, stacks, directories, and entry points. */
export class InventoryService {
  constructor(private readonly storage: StorageEngine) {}

  async scan(): Promise<ProjectInventory> {
    const root = this.storage.projectRoot;
    const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
    const topLevelDirs: string[] = [];
    const manifests: string[] = [];
    const stacks = new Set<string>();

    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name) && !entry.name.startsWith('.')) {
          topLevelDirs.push(entry.name);
        }
      } else if (entry.isFile() && Object.hasOwn(MANIFEST_STACKS, entry.name)) {
        manifests.push(entry.name);
        const stack = MANIFEST_STACKS[entry.name];
        if (stack) stacks.add(stack);
      }
    }

    const entryPoints: string[] = [];
    for (const candidate of ENTRY_CANDIDATES) {
      if (await safeExists(path.join(root, candidate))) {
        entryPoints.push(candidate);
      }
    }

    let packageSummary: ProjectInventory['package_summary'];
    if (manifests.includes('package.json')) {
      try {
        const raw = await readFile(path.join(root, 'package.json'), 'utf8');
        const pkg = JSON.parse(raw) as {
          name?: unknown;
          packageManager?: unknown;
          scripts?: Record<string, unknown>;
          workspaces?: unknown;
        };
        packageSummary = {
          ...(typeof pkg.name === 'string' ? { name: pkg.name } : {}),
          ...(typeof pkg.packageManager === 'string' ? { package_manager: pkg.packageManager } : {}),
          scripts: pkg.scripts && typeof pkg.scripts === 'object' ? Object.keys(pkg.scripts).sort() : [],
          ...(Array.isArray(pkg.workspaces)
            ? { workspaces: pkg.workspaces.filter((item): item is string => typeof item === 'string') }
            : {}),
        };
      } catch {
        // Ignore malformed package.json during best-effort read-only inventory.
      }
    }

    const guardrailInitialized = await safeExists(path.join(this.storage.stateRoot, 'project.json'));

    return {
      project_root: root,
      guardrail_initialized: guardrailInitialized,
      detected_stacks: [...stacks].sort(),
      manifests,
      top_level_dirs: topLevelDirs,
      entry_points: entryPoints,
      ...(packageSummary ? { package_summary: packageSummary } : {}),
    };
  }
}
