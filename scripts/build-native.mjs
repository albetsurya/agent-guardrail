import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = path.join(root, 'rust', 'bindings', 'node', 'Cargo.toml');
const outputDir = path.join(root, 'packages', 'native');
const platformLibrary = {
  linux: path.join(root, 'rust', 'target', 'release', 'libagent_guardrail_native.so'),
  darwin: path.join(root, 'rust', 'target', 'release', 'libagent_guardrail_native.dylib'),
  win32: path.join(root, 'rust', 'target', 'release', 'agent_guardrail_native.dll'),
}[process.platform];

if (!platformLibrary) {
  throw new Error(`Unsupported native build platform: ${process.platform}`);
}

const result = spawnSync('cargo', ['build', '--manifest-path', manifest, '--release'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

await mkdir(outputDir, { recursive: true });
await copyFile(platformLibrary, path.join(outputDir, 'agent_guardrail_native.node'));
process.stdout.write('Built packages/native/agent_guardrail_native.node\n');
