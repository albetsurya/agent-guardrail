const { createRequire } = require('node:module');
const requireFromHere = createRequire(__filename);

const PLATFORM_PACKAGES = {
  'darwin-arm64': '@agent-guardrail/native-darwin-arm64',
  'darwin-x64': '@agent-guardrail/native-darwin-x64',
  'win32-x64': '@agent-guardrail/native-win32-x64-msvc',
  'linux-x64-gnu': '@agent-guardrail/native-linux-x64-gnu',
};

function getPlatformKey() {
  if (process.platform === 'linux') {
    let glibc = false;
    try {
      glibc = Boolean(process.report?.getReport?.().header?.glibcVersionRuntime);
    } catch {
      glibc = false;
    }
    return process.arch === 'x64' && glibc ? 'linux-x64-gnu' : `linux-${process.arch}-${glibc ? 'gnu' : 'musl'}`;
  }
  return `${process.platform}-${process.arch}`;
}

function loadNativeEngine() {
  const key = getPlatformKey();
  const packageName = PLATFORM_PACKAGES[key];
  if (!packageName) {
    const error = new Error(
      `AgentGuardrail Rust engine does not provide a native binary for ${process.platform}/${process.arch} (${key}). Supported targets: Linux x64 GNU, macOS x64/arm64, and Windows x64 MSVC.`,
    );
    error.code = 'NATIVE_ENGINE_UNAVAILABLE';
    throw error;
  }
  try {
    return requireFromHere(packageName);
  } catch (cause) {
    const error = new Error(
      `AgentGuardrail native package ${packageName} is missing or failed to load. Reinstall @agent-guardrail/core with optional dependencies enabled. Platform: ${key}.`,
      { cause },
    );
    error.code = 'NATIVE_ENGINE_UNAVAILABLE';
    throw error;
  }
}

module.exports = { loadNativeEngine };
