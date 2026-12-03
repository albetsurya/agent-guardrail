import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const { GITHUB_EVENT_NAME: event, GITHUB_REF: ref, GITHUB_REF_NAME: refName, GITHUB_OUTPUT: output } = process.env;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const versionAt = (commit) => JSON.parse(git('show', `${commit}:package.json`)).version;

const head = git('rev-parse', 'HEAD');
const version = versionAt(head);
if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error('Expected a stable workspace version.');
}

let tag = '';
let sourceSha = head;
if (event === 'push' || event === 'workflow_dispatch') {
  const resume = event === 'workflow_dispatch';
  if (resume && (ref !== 'refs/heads/main' || head !== git('rev-parse', 'origin/main'))) {
    throw new Error('Resume dispatch must use the current main commit.');
  }

  tag = resume ? process.env.REQUESTED_RELEASE_TAG : refName;
  if (tag !== `v${version}` || (!resume && ref !== `refs/tags/${tag}`)) {
    throw new Error(`Release tag must match workspace version v${version}.`);
  }

  sourceSha = git('rev-parse', '--verify', `refs/tags/${tag}^{commit}`);
  if (!resume && sourceSha !== head) throw new Error('The release tag must point to the checked-out commit.');
  const ancestry = spawnSync('git', ['merge-base', '--is-ancestor', sourceSha, 'origin/main'], { stdio: 'inherit' });
  if (ancestry.error) throw ancestry.error;
  if (ancestry.status !== 0) throw new Error('The release tag must point to a commit on main.');

  if (versionAt(sourceSha) !== version) {
    throw new Error(`The tagged commit must declare workspace version ${version}.`);
  }
} else if (event !== 'pull_request') {
  throw new Error('Unsupported release workflow event.');
}

appendFileSync(output, `version=${version}\ntag=${tag}\nsource_sha=${sourceSha}\n`);
