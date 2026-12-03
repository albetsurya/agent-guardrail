#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACK_PERSISTENT = process.argv.includes('--pack');

const PUBLISHABLE_PACKAGES = [
  {
    dir: 'packages/core',
    expectedFiles: [
      'package/dist/index.js',
      'package/dist/index.d.ts',
      'package/dist/native/index.js',
      'package/dist/native/agent_guardrail_native.node',
    ],
  },
  {
    dir: 'packages/cli',
    expectedFiles: [
      'package/dist/index.js',
      'package/dist/commands.js',
      'package/dist/skills.js',
      'package/hooks/guardrail-hook.mjs',
      'package/skills-lib.mjs',
      'package/skills/project-kickoff/SKILL.md',
      'package/skills/anti-slop-code/SKILL.md',
    ],
    expectedBins: ['agent-guard'],
  },
  {
    dir: 'packages/mcp-server',
    expectedFiles: ['package/dist/index.js', 'package/dist/index.d.ts'],
    expectedBins: ['agent-guardrail-mcp'],
  },
];

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`Release readiness check failed: ${msg}`);
  }
}

const rootPkg = readJson(join(ROOT_DIR, 'package.json'));
assert(rootPkg.private === true, 'Root monorepo package.json must remain private: true');
assert(existsSync(join(ROOT_DIR, 'LICENSE')), 'Root LICENSE file must exist');
assert(existsSync(join(ROOT_DIR, 'SECURITY.md')), 'Root SECURITY.md file must exist');
assert(existsSync(join(ROOT_DIR, 'CHANGELOG.md')), 'Root CHANGELOG.md file must exist');

const destDir = PACK_PERSISTENT ? join(ROOT_DIR, 'dist/npm') : mkdtempSync(join(tmpdir(), 'agent-guardrail-pack-'));
mkdirSync(destDir, { recursive: true });

try {
  const packedSummary = [];

  for (const item of PUBLISHABLE_PACKAGES) {
    const pkgDir = join(ROOT_DIR, item.dir);
    const pkgJson = readJson(join(pkgDir, 'package.json'));
    const name = pkgJson.name;

    assert(pkgJson.private !== true, `${name} must not set private: true`);
    assert(pkgJson.version === rootPkg.version, `${name} version (${pkgJson.version}) != root (${rootPkg.version})`);
    assert(pkgJson.license === 'MIT', `${name} must specify MIT license`);
    assert(pkgJson.publishConfig?.access === 'public', `${name} must declare publishConfig.access = public`);
    assert(pkgJson.repository?.url, `${name} must declare repository.url`);
    assert(Array.isArray(pkgJson.files) && pkgJson.files.includes('dist'), `${name} files must include "dist"`);

    if (item.expectedBins) {
      const actualBins = Object.keys(pkgJson.bin ?? {});
      assert(
        actualBins.length === item.expectedBins.length && item.expectedBins.every((bin) => actualBins.includes(bin)),
        `${name} bin keys mismatch: expected [${item.expectedBins.join(', ')}], got [${actualBins.join(', ')}]`,
      );
    }

    const packOut = execFileSync('pnpm', ['pack', '--pack-destination', destDir], {
      cwd: pkgDir,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    const tgzName = packOut
      .trim()
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.endsWith('.tgz'));
    assert(tgzName, `pnpm pack did not produce a .tgz filename for ${name}`);

    const tgzPath = resolve(destDir, basename(tgzName));
    const tarList = execFileSync('tar', ['-tzf', basename(tgzPath)], {
      cwd: dirname(tgzPath),
      encoding: 'utf8',
    })
      .trim()
      .split(/\r?\n/);

    for (const expected of item.expectedFiles) {
      assert(tarList.includes(expected), `${name} tarball missing ${expected}`);
    }
    assert(!tarList.some((entry) => entry.includes('.tsbuildinfo')), `${name} tarball leaks .tsbuildinfo`);
    assert(!tarList.some((entry) => entry.includes('/tests/')), `${name} tarball leaks tests/`);
    assert(!tarList.some((entry) => entry.includes('.env')), `${name} tarball leaks .env`);
    assert(!tarList.some((entry) => entry.includes('.agentguardrail')), `${name} tarball leaks .agentguardrail`);

    packedSummary.push({ name, version: pkgJson.version, tarball: basename(tgzPath), files: tarList.length });
  }

  console.log('Release readiness verified:');
  console.table(packedSummary);
} finally {
  if (!PACK_PERSISTENT) {
    rmSync(destDir, { recursive: true, force: true });
  }
}
