import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('./prepare-release.mjs', import.meta.url));
let repo: string;

function git(...args: string[]) {
  return execFileSync(
    'git',
    ['-c', 'user.name=Release Test', '-c', 'user.email=release@example.invalid', '-c', 'commit.gpgSign=false', ...args],
    { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
}

function commit(version: string, message: string) {
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ version }));
  git('add', 'package.json');
  git('commit', '--allow-empty', '-m', message);
  return git('rev-parse', 'HEAD');
}

function run(event: string, ref: string, tag = '') {
  const output = join(repo, 'github-output');
  writeFileSync(output, '');
  const result = spawnSync(process.execPath, [script], {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_EVENT_NAME: event,
      GITHUB_REF: ref,
      GITHUB_REF_NAME: ref.split('/').at(-1),
      GITHUB_OUTPUT: output,
      REQUESTED_RELEASE_TAG: tag,
    },
  });
  return { status: result.status, stderr: result.stderr, output: readFileSync(output, 'utf8') };
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'agent-guardrail-release-source-'));
  git('init', '-b', 'main');
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe('release source selection', () => {
  it('resumes an annotated release tag at its commit after main advances', () => {
    const tagged = commit('0.1.5', 'tagged release');
    git('tag', '-a', 'v0.1.5', '-m', 'release');
    const main = commit('0.1.5', 'later workflow revision');
    git('update-ref', 'refs/remotes/origin/main', main);

    const result = run('workflow_dispatch', 'refs/heads/main', 'v0.1.5');
    expect(result.status, result.stderr).toBe(0);
    expect(result.output).toBe(`version=0.1.5\ntag=v0.1.5\nsource_sha=${tagged}\n`);
  });

  it('uses the checked-out commit for a pull request rehearsal', () => {
    const head = commit('0.1.5', 'pull request');
    const result = run('pull_request', 'refs/pull/10/merge');
    expect(result.status, result.stderr).toBe(0);
    expect(result.output).toBe(`version=0.1.5\ntag=\nsource_sha=${head}\n`);
  });

  it('accepts a tag push at the matching checked-out commit', () => {
    const tagged = commit('0.1.5', 'release commit');
    git('tag', 'v0.1.5');
    git('update-ref', 'refs/remotes/origin/main', tagged);
    const result = run('push', 'refs/tags/v0.1.5');
    expect(result.status, result.stderr).toBe(0);
    expect(result.output).toBe(`version=0.1.5\ntag=v0.1.5\nsource_sha=${tagged}\n`);
  });

  it('rejects a dispatch tag that differs from the workspace version', () => {
    const head = commit('0.1.5', 'main');
    git('update-ref', 'refs/remotes/origin/main', head);
    const result = run('workflow_dispatch', 'refs/heads/main', 'v0.1.4');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Release tag must match workspace version');
    expect(result.output).toBe('');
  });

  it('rejects a tag outside the history of main', () => {
    const main = commit('0.1.5', 'main');
    git('update-ref', 'refs/remotes/origin/main', main);
    git('switch', '-c', 'other');
    commit('0.1.5', 'unmerged commit');
    git('tag', 'v0.1.5');
    git('switch', 'main');
    const result = run('workflow_dispatch', 'refs/heads/main', 'v0.1.5');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('The release tag must point to a commit on main');
    expect(result.output).toBe('');
  });

  it('rejects a tag whose commit declares a different version', () => {
    commit('0.1.4', 'older package version');
    git('tag', 'v0.1.5');
    const main = commit('0.1.5', 'current package version');
    git('update-ref', 'refs/remotes/origin/main', main);
    const result = run('workflow_dispatch', 'refs/heads/main', 'v0.1.5');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('The tagged commit must declare workspace version 0.1.5');
    expect(result.output).toBe('');
  });
});
