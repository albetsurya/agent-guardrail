import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishPackages } from './publish-npm-release.mjs';

vi.mock('node:child_process', { spy: true });

const version = '0.1.5';
const packages = [
  'native-linux-x64-gnu',
  'native-darwin-x64',
  'native-darwin-arm64',
  'native-win32-x64-msvc',
  'native',
  'core',
  'cli',
  'mcp-server',
].map((name) => ({ name: `@agent-guardrail/${name}`, path: `${name}.tgz`, integrity: `integrity-${name}` }));
const uploads = vi.mocked(execFileSync);
const published = new Map<string, string>();

beforeEach(() => {
  published.clear();
  vi.stubEnv('NODE_AUTH_TOKEN', 'test-token');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const name = decodeURIComponent(new URL(url).pathname.split('/')[1] ?? '');
      const integrity = published.get(name);
      return integrity ? Response.json({ dist: { integrity } }) : new Response(null, { status: 404 });
    }),
  );
  uploads.mockImplementation((_command, args) => {
    const pkg = packages.find((entry) => entry.path === args?.[1]);
    if (!pkg) throw new Error('Unexpected package sent to npm');
    published.set(pkg.name, pkg.integrity);
    return Buffer.alloc(0);
  });
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('npm release publication', () => {
  it('publishes native binaries before their consumers and skips identical versions on retry', async () => {
    published.set(packages[0].name, packages[0].integrity);
    await publishPackages(packages, version);
    expect(uploads.mock.calls.map(([, args]) => args?.[1])).toEqual(packages.slice(1).map((pkg) => pkg.path));
    uploads.mockClear();

    await publishPackages(packages, version);
    expect(uploads).not.toHaveBeenCalled();
  });

  it('reports every immutable integrity conflict before publishing anything', async () => {
    published.set(packages[1].name, 'different-darwin-integrity');
    published.set(packages[packages.length - 1].name, 'different-mcp-integrity');
    await expect(publishPackages(packages, version)).rejects.toThrow(
      new RegExp(packages[1].name + '.*' + packages[packages.length - 1].name, 's'),
    );
    expect(uploads).not.toHaveBeenCalled();
  });

  it('requires a publish token', async () => {
    vi.stubEnv('NODE_AUTH_TOKEN', '');
    await expect(publishPackages(packages, version)).rejects.toThrow('NPM_TOKEN is required');
    expect(uploads).not.toHaveBeenCalled();
  });
});
