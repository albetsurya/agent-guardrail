import { spawnSync } from 'node:child_process';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = path.join(root, 'rust', 'bindings', 'node', 'Cargo.toml');
const target = (() => {
  if (process.platform === 'linux' && process.arch === 'x64') {
    const glibc = Boolean(process.report?.getReport?.().header?.glibcVersionRuntime);
    return glibc ? { name: 'native-linux-x64-gnu', library: 'libagent_guardrail_native.so' } : null;
  }
  if (process.platform === 'darwin' && process.arch === 'x64') {
    return { name: 'native-darwin-x64', library: 'libagent_guardrail_native.dylib' };
  }
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    return { name: 'native-darwin-arm64', library: 'libagent_guardrail_native.dylib' };
  }
  if (process.platform === 'win32' && process.arch === 'x64') {
    return { name: 'native-win32-x64-msvc', library: 'agent_guardrail_native.dll' };
  }
  return null;
})();

if (!target) {
  throw new Error(
    `Unsupported native build target: ${process.platform}/${process.arch}. Supported: linux-x64-gnu, darwin-x64, darwin-arm64, win32-x64-msvc.`,
  );
}

const result = spawnSync('cargo', ['build', '--manifest-path', manifest, '--release', '--locked'], {
  cwd: root,
  stdio: 'inherit',
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

const source = path.join(root, 'rust', 'target', 'release', target.library);
const packageDir = path.join(root, 'packages', target.name);
await mkdir(packageDir, { recursive: true });
await copyFile(source, path.join(packageDir, 'agent_guardrail_native.node'));
process.stdout.write(`Built @agent-guardrail/${target.name} for ${process.platform}/${process.arch}.\n`);
