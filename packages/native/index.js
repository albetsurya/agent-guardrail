import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const nativePath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'agent_guardrail_native.node');

/**
 * Load the compiled NAPI module on demand.
 * A missing or unloadable binary is always an explicit error; there is no JS fallback.
 */
export function loadNativeEngine() {
  try {
    return require(nativePath);
  } catch (cause) {
    const error = new Error(
      'AgentGuardrail Rust engine is unavailable. Build the native module for this platform before enabling Rust policy evaluation.',
      { cause },
    );
    error.code = 'NATIVE_ENGINE_UNAVAILABLE';
    throw error;
  }
}
