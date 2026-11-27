import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { GuardrailError, ValidationError } from '../errors.js';
import type { StorageEngine } from '../storage.js';

export type SlopRuleId =
  | 'SLOP-CODE-01'
  | 'SLOP-CODE-02'
  | 'SLOP-CODE-03'
  | 'SLOP-CODE-04'
  | 'SLOP-COPY-01'
  | 'SLOP-COPY-02';

export interface AuditFinding {
  id: number;
  rule: SlopRuleId;
  severity: 'high' | 'medium' | 'low';
  file: string;
  line: number;
  message: string;
  excerpt: string;
}

export interface AuditReport {
  project_root: string;
  scanned_path: string;
  files_scanned: number;
  truncated: boolean;
  findings_count: number;
  findings: AuditFinding[];
}

export interface AuditOptions {
  targetPath?: string;
  includeTests?: boolean;
  maxFiles?: number;
  maxFindings?: number;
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
  '.claude',
  '.codex',
  '.cursor',
  '.agent',
  '.agents',
  '.opencode',
]);

const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java', '.cs']);
const COPY_EXTENSIONS = new Set(['.md', '.mdx', '.txt', '.html', '.tsx', '.jsx']);
const MAX_FILE_BYTES = 256 * 1024;

const CODE_RULES: Array<{
  rule: SlopRuleId;
  severity: AuditFinding['severity'];
  pattern: RegExp;
  message: string;
}> = [
  {
    rule: 'SLOP-CODE-01',
    severity: 'low',
    pattern: /^\s*(?:\/\/|#|\/\*)\s*(?:={4,}|-{4,}|\*{4,})/,
    message: 'Decorative separator banner in comment; replace with concise note or remove.',
  },
  {
    rule: 'SLOP-CODE-02',
    severity: 'low',
    pattern: /^\s*(?:\/\/|#).*[\u{2705}\u{1F680}\u{1F512}\u{2728}\u{1F525}\u{26A1}]/u,
    message: 'Decorative emoji in code comment; use plain technical text.',
  },
  {
    rule: 'SLOP-CODE-03',
    severity: 'low',
    pattern:
      /(?:^\s*\}\s*(?:\/\/|#)\s*end\b|^\s*(?:\/\/|#)\s*end\s+of\s+(?:if|for|while|function|class|method|block)\b)/i,
    message: 'Redundant end-of-block comment marker.',
  },
  {
    rule: 'SLOP-CODE-04',
    severity: 'medium',
    pattern: /(?:\/\/|#)\s*TODO:\s*(?:improve|fix\s+this|add\s+more\s+\w+|handle\s+errors?|optimize)\s*$/i,
    message: 'Vague placeholder TODO without an actionable task or constraint.',
  },
];

const COPY_RULES: Array<{
  rule: SlopRuleId;
  severity: AuditFinding['severity'];
  pattern: RegExp;
  message: string;
}> = [
  {
    rule: 'SLOP-COPY-01',
    severity: 'medium',
    pattern:
      /\b(?:unlock the power|elevate your|delve into|ushering in a new era|game-changer|next-level|cutting-edge|revolutionary)\b/i,
    message: 'Generic AI marketing buzzword; replace with specific product behavior.',
  },
  {
    rule: 'SLOP-COPY-02',
    severity: 'high',
    pattern: /\b(?:lorem ipsum|coming soon|insert\s+[a-z0-9 _-]+\s+here)\b/i,
    message: 'Unfinished placeholder text detected before delivery.',
  },
];

function isSkippedRelativeFile(relPath: string, includeTests: boolean): boolean {
  const norm = relPath.replaceAll('\\', '/');
  if (
    norm === 'THIRD_PARTY_NOTICES.md' ||
    norm.startsWith('skills/anti-slop-') ||
    norm.includes('/skills/anti-slop-')
  ) {
    return true;
  }
  if (!includeTests) {
    if (norm.startsWith('tests/') || norm.includes('/tests/') || /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(norm)) {
      return true;
    }
  }
  return false;
}

/** Runs deterministic, offline Anti-Slop static checks on repository source and docs. */
export class AuditService {
  constructor(private readonly storage: StorageEngine) {}

  async scan(options: AuditOptions = {}): Promise<AuditReport> {
    const projectRoot = this.storage.projectRoot;
    const canonicalRoot = await realpath(projectRoot);
    const maxFiles = options.maxFiles ?? 400;
    const maxFindings = options.maxFindings ?? 100;
    const includeTests = Boolean(options.includeTests);

    let scanRoot = projectRoot;
    if (options.targetPath) {
      if (path.isAbsolute(options.targetPath)) {
        throw new GuardrailError('Audit target path must be relative to the project root.', 'PATH_OUTSIDE_PROJECT');
      }
      const candidate = path.resolve(projectRoot, options.targetPath);
      const rel = path.relative(projectRoot, candidate);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new GuardrailError('Audit target path escapes project directory.', 'PATH_OUTSIDE_PROJECT');
      }
      const info = await lstat(candidate).catch(() => null);
      if (!info) {
        throw new ValidationError(`Audit path does not exist: ${options.targetPath}`);
      }
      if (info.isSymbolicLink()) {
        throw new GuardrailError(`Refusing symlinked audit path: ${options.targetPath}`, 'PATH_OUTSIDE_PROJECT');
      }
      const canonicalCandidate = await realpath(candidate);
      const canonicalRel = path.relative(canonicalRoot, canonicalCandidate);
      if (canonicalRel.startsWith('..') || path.isAbsolute(canonicalRel)) {
        throw new GuardrailError('Audit target path resolves outside project directory.', 'PATH_OUTSIDE_PROJECT');
      }
      scanRoot = candidate;
    }

    const findings: AuditFinding[] = [];
    let filesScanned = 0;
    let truncated = false;

    const visit = async (dirOrFile: string): Promise<void> => {
      if (filesScanned >= maxFiles || findings.length >= maxFindings) {
        truncated = true;
        return;
      }

      const info = await lstat(dirOrFile).catch(() => null);
      if (!info || info.isSymbolicLink()) return;

      if (info.isDirectory()) {
        const base = path.basename(dirOrFile);
        if (dirOrFile !== scanRoot && IGNORED_DIRS.has(base)) return;
        const entries = await readdir(dirOrFile, { withFileTypes: true }).catch(() => []);
        for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
          if (entry.isSymbolicLink()) continue;
          if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue;
          await visit(path.join(dirOrFile, entry.name));
          if (truncated) break;
        }
        return;
      }

      if (!info.isFile() || info.size > MAX_FILE_BYTES) return;
      const ext = path.extname(dirOrFile).toLowerCase();
      const checkCode = CODE_EXTENSIONS.has(ext);
      const checkCopy = COPY_EXTENSIONS.has(ext);
      if (!checkCode && !checkCopy) return;

      const relFile = path.relative(projectRoot, dirOrFile).replaceAll('\\', '/');
      if (isSkippedRelativeFile(relFile, includeTests)) return;

      filesScanned += 1;
      const content = await readFile(dirOrFile, 'utf8').catch(() => null);
      if (content === null) return;

      const lines = content.split(/\r?\n/);
      for (let idx = 0; idx < lines.length; idx += 1) {
        const lineText = lines[idx] ?? '';
        const rules = [...(checkCode ? CODE_RULES : []), ...(checkCopy ? COPY_RULES : [])];
        for (const rule of rules) {
          if (rule.pattern.test(lineText)) {
            findings.push({
              id: findings.length + 1,
              rule: rule.rule,
              severity: rule.severity,
              file: relFile,
              line: idx + 1,
              message: rule.message,
              excerpt: lineText.trim().slice(0, 140),
            });
            if (findings.length >= maxFindings) {
              truncated = true;
              return;
            }
          }
        }
      }
    };

    await visit(scanRoot);

    return {
      project_root: projectRoot,
      scanned_path: path.relative(projectRoot, scanRoot).replaceAll('\\', '/') || '.',
      files_scanned: filesScanned,
      truncated,
      findings_count: findings.length,
      findings,
    };
  }
}
