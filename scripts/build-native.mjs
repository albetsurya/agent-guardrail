import { spawnSync } from 'node:child_process';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = path.join(root, 'rust', 'bindings', 'node', 'Cargo.toml');
const outputDir = path.join(root, 'packages', 'native');
const coreNativeDir = path.join(root, 'packages', 'core', 'dist', 'native');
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
});

if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

await mkdir(outputDir, { recursive: true });
await copyFile(platformLibrary, path.join(outputDir, 'agent_guardrail_native.node'));

// Keep the compiled addon alongside Core's distributable output when Core has
// already been built. Source-tree development continues to load packages/native.
try {
  await mkdir(coreNativeDir, { recursive: true });
  await copyFile(path.join(outputDir, 'index.js'), path.join(coreNativeDir, 'index.js'));
  await copyFile(
    path.join(outputDir, 'agent_guardrail_native.node'),
    path.join(coreNativeDir, 'agent_guardrail_native.node'),
  );
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}
process.stdout.write('Built packages/native/agent_guardrail_native.node\n');
