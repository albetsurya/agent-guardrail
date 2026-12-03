import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const registry = 'https://registry.npmjs.org';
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

const visibilityTimeoutMs = Number(process.env.NPM_VISIBILITY_TIMEOUT_MS ?? 10 * 60 * 1000);
const visibilityPollIntervalMs = Number(process.env.NPM_VISIBILITY_POLL_INTERVAL_MS ?? 10_000);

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

async function waitForRegistryMatch(pkg, version, publishError) {
  const deadline = Date.now() + visibilityTimeoutMs;
  while (true) {
    if (await matchesRegistry(pkg, version)) return;
    if (Date.now() >= deadline) {
      const reason = publishError ? ` npm publish reported: ${publishError.message}` : '';
      throw new Error(
        `${pkg.name}@${version} did not become visible with the expected integrity within ${visibilityTimeoutMs}ms.${reason}`,
      );
    }
    await delay(Math.min(visibilityPollIntervalMs, Math.max(1, deadline - Date.now())));
  }
}

export async function publishPackages(packages, version) {
  if (!process.env.NODE_AUTH_TOKEN) throw new Error('NPM_TOKEN is required to publish the release.');
  // Check every version before publishing any packages and reuse identical tarballs on a failed-job rerun.
  // Collect all conflicts so a failed preflight identifies every immutable version mismatch at once.
  const checks = await Promise.all(
    packages.map(async (pkg) => {
      try {
        return { matched: await matchesRegistry(pkg, version) };
      } catch (error) {
        return { error };
      }
    }),
  );
  const conflicts = checks.flatMap((check, index) =>
    check.error ? [`${packages[index].name}@${version}: ${check.error.message}`] : [],
  );
  if (conflicts.length) {
    throw new Error(`npm release preflight found ${conflicts.length} integrity conflict(s):\n${conflicts.join('\n')}`);
  }
  const alreadyPublished = checks.map((check) => check.matched);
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
      const message = String(error?.stderr ?? error?.message ?? error);
      // npm may accept a version into processing, then return E409 on a retry while
      // that same version is still being finalized. Verify registry integrity before
      // treating this as a recoverable publication instead of blindly re-publishing.
      if (!/E409|Cannot publish over previously staged version/i.test(message)) throw error;
      publishError = error;
      console.warn(
        `npm reported a version conflict for ${pkg.name}@${version}; waiting for registry visibility and verifying integrity.`,
      );
    }

    await waitForRegistryMatch(pkg, version, publishError);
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
