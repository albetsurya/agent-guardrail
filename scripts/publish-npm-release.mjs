import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const registry = 'https://registry.npmjs.org';
const visibilityTimeoutMs = Number(process.env.NPM_VISIBILITY_TIMEOUT_MS ?? 10 * 60_000);
const initialPollDelayMs = 5_000;
const maxPollDelayMs = 20_000;
const bundle = new URL('../dist/release/', import.meta.url);
const packageNames = [
  'native-linux-x64-gnu',
  'native-darwin-x64',
  'native-darwin-arm64',
  'native-win32-x64-msvc',
  'native',
  'core',
  'cli',
  'mcp-server',
];
function readPackages(version) {
  const expectedFiles = packageNames.map((name) => `agent-guardrail-${name}-${version}.tgz`);
  const archiveFiles = readdirSync(bundle).filter((name) => name.endsWith('.tgz'));
  if (archiveFiles.length !== expectedFiles.length || !expectedFiles.every((name) => archiveFiles.includes(name))) {
    throw new Error(`Expected exactly these npm tarballs in dist/release: ${expectedFiles.join(', ')}`);
  }

  return packageNames.map((name, index) => {
    const path = fileURLToPath(new URL(expectedFiles[index], bundle));
    const integrity = createHash('sha512').update(readFileSync(path)).digest('base64');
    return { name: `@agent-guardrail/${name}`, path, integrity: `sha512-${integrity}` };
  });
}

async function matchesRegistry(pkg, version) {
  const url = `${registry}/${encodeURIComponent(pkg.name)}/${version}`;
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`Could not check ${pkg.name}@${version} (HTTP ${response.status}).`);
  const manifest = await response.json();
  if (manifest.dist?.integrity !== pkg.integrity) {
    throw new Error(`${pkg.name}@${version} is already on npm with different contents.`);
  }
  return true;
}

async function waitForRegistry(pkg, version, timeoutMs = visibilityTimeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let pollDelayMs = initialPollDelayMs;
  while (Date.now() < deadline) {
    if (await matchesRegistry(pkg, version)) return true;
    const remainingMs = deadline - Date.now();
    await delay(Math.min(pollDelayMs, remainingMs));
    pollDelayMs = Math.min(pollDelayMs * 2, maxPollDelayMs);
  }
  return matchesRegistry(pkg, version);
}

export async function publishPackages(packages, version) {
  if (!process.env.NODE_AUTH_TOKEN) throw new Error('NPM_TOKEN is required to publish the release.');
  // Check every version before publishing any packages and reuse identical tarballs on a failed-job rerun.
  const alreadyPublished = await Promise.all(packages.map((pkg) => matchesRegistry(pkg, version)));
  for (const [index, pkg] of packages.entries()) {
    if (alreadyPublished[index]) {
      console.log(`${pkg.name}@${version} already matches the verified tarball.`);
      continue;
    }

    let publishError;
    try {
      execFileSync('npm', ['publish', pkg.path, '--access', 'public', '--ignore-scripts', '--registry', registry], {
        stdio: 'inherit',
      });
    } catch (error) {
      // npm may return a conflict while an earlier accepted publish is still propagating.
      // Verify the registry integrity before deciding whether the publish actually failed.
      publishError = error;
      const details = `${error?.message ?? ''}\n${error?.stderr?.toString?.() ?? ''}`;
      if (!/E409|409 Conflict|previously staged/i.test(details)) throw error;
    }

    console.log(`Waiting for ${pkg.name}@${version} to become visible on npm (up to ${Math.round(visibilityTimeoutMs / 60_000)} minutes).`);
    const visible = await waitForRegistry(pkg, version);
    if (!visible) {
      if (publishError) throw publishError;
      throw new Error(`${pkg.name}@${version} was accepted by npm but did not become visible within ${visibilityTimeoutMs}ms.`);
    }
    console.log(`${pkg.name}@${version} is visible and its integrity matches the verified tarball.`);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const mode = process.argv[2];
  if (mode !== '--verify' && mode !== '--publish') {
    throw new Error('Pass --verify to check the bundle or --publish to upload it to npm.');
  }
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const packages = readPackages(version);
  if (mode === '--verify') {
    console.log(`Verified all ${packages.length} npm tarballs for v${version}.`);
  } else {
    await publishPackages(packages, version);
  }
}
