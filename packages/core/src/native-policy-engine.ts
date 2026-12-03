import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GuardrailError } from './errors.js';

const require = createRequire(import.meta.url);
const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
export const POLICY_CONTRACT_VERSION = 1;
export const POLICY_ENGINE_VERSION = 1;

interface NativePolicyModule {
  evaluatePolicy(requestJson: string): string;
  nativeEngineInfo(): string;
}

function loadNativeEngine(): NativePolicyModule {
  try {
    const candidates = [
      path.resolve(moduleDirectory, './native/index.js'),
      path.resolve(moduleDirectory, '../../native/index.js'),
      path.resolve(moduleDirectory, '../../../packages/native/index.js'),
    ];
    const nativeLoaderPath = candidates.find((candidate) => existsSync(candidate));
    if (!nativeLoaderPath) throw new Error('The @agent-guardrail/native package loader was not found.');
    const loader = require(nativeLoaderPath) as { loadNativeEngine: () => NativePolicyModule };
    return loader.loadNativeEngine();
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Native package or binary is unavailable.';
    throw new GuardrailError(`Rust policy engine is unavailable: ${detail}`, 'NATIVE_ENGINE_UNAVAILABLE');
  }
}

export type NativePolicyOperation = 'evaluate_action' | 'propose_scope_change' | 'apply_scope_change';
export type NativeScopeStatus = 'draft' | 'approved';
export type NativeProposalStatus = 'pending_approval' | 'approved' | 'rejected' | 'deferred';

export interface NativePolicyRequest {
  contract_version: number;
  policy_version: number;
  operation: NativePolicyOperation;
  scope_status: NativeScopeStatus;
  scope_version: number;
  expected_scope_version: number | null;
  proposal: {
    proposal_id: string;
    proposal_revision: number;
    status: NativeProposalStatus;
  } | null;
  approval: {
    decision: 'approved' | 'rejected' | 'deferred';
    source: 'interactive_cli';
    proposal_id: string;
    proposal_revision: number;
    scope_version: number;
  } | null;
  proposed_delta: string[];
}

export interface NativePolicyResponse {
  contract_version: number;
  policy_version: number;
  outcome: 'ALLOW' | 'DENY' | 'REQUIRE_APPROVAL' | 'INVALID';
  reason_code: string;
  explanation_key: string;
  approval_required: boolean;
  scope_version: number;
  proposal_id: string | null;
}

export interface PolicyEnginePort {
  evaluate(request: NativePolicyRequest): NativePolicyResponse;
}

type NativeModuleLoader = () => NativePolicyModule;

function isPolicyResponse(value: unknown): value is NativePolicyResponse {
  if (!value || typeof value !== 'object') return false;
  const response = value as Record<string, unknown>;
  return (
    typeof response.contract_version === 'number' &&
    typeof response.policy_version === 'number' &&
    ['ALLOW', 'DENY', 'REQUIRE_APPROVAL', 'INVALID'].includes(String(response.outcome)) &&
    typeof response.reason_code === 'string' &&
    typeof response.explanation_key === 'string' &&
    typeof response.approval_required === 'boolean' &&
    Number.isSafeInteger(response.scope_version) &&
    (typeof response.proposal_id === 'string' || response.proposal_id === null)
  );
}

/**
 * Create the Rust-backed evaluator adapter.
 *
 * The native module is loaded explicitly and fails closed when its platform
 * binary is missing. No TypeScript policy fallback is provided.
 */
export function createNativePolicyEngine(loadModule: NativeModuleLoader = loadNativeEngine): PolicyEnginePort {
  let native: NativePolicyModule;
  try {
    native = loadModule();
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Unknown native module load error.';
    throw new GuardrailError(`Rust policy engine is unavailable: ${detail}`, 'NATIVE_ENGINE_UNAVAILABLE');
  }

  let engineInfo: unknown;
  try {
    engineInfo = JSON.parse(native.nativeEngineInfo());
  } catch {
    throw new GuardrailError('Rust policy engine returned malformed engine metadata.', 'NATIVE_ENGINE_ERROR');
  }
  if (
    !engineInfo ||
    typeof engineInfo !== 'object' ||
    (engineInfo as Record<string, unknown>).engine !== 'agent-guardrail-rust' ||
    (engineInfo as Record<string, unknown>).contract_version !== POLICY_CONTRACT_VERSION ||
    (engineInfo as Record<string, unknown>).policy_version !== POLICY_ENGINE_VERSION
  ) {
    throw new GuardrailError(
      'Rust policy engine version is incompatible with this Core contract.',
      'NATIVE_ENGINE_ERROR',
    );
  }

  return {
    evaluate(request) {
      if (request.contract_version !== POLICY_CONTRACT_VERSION || request.policy_version !== POLICY_ENGINE_VERSION) {
        throw new GuardrailError(
          'Core attempted to submit an unsupported policy contract version.',
          'NATIVE_ENGINE_ERROR',
        );
      }

      let responseJson: string;
      try {
        responseJson = native.evaluatePolicy(JSON.stringify(request));
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Unknown native evaluation error.';
        throw new GuardrailError(`Rust policy evaluation failed: ${detail}`, 'NATIVE_ENGINE_ERROR');
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(responseJson);
      } catch {
        throw new GuardrailError('Rust policy engine returned malformed JSON.', 'NATIVE_ENGINE_ERROR');
      }

      if (!isPolicyResponse(parsed)) {
        throw new GuardrailError('Rust policy engine returned an invalid response contract.', 'NATIVE_ENGINE_ERROR');
      }
      if (parsed.contract_version !== POLICY_CONTRACT_VERSION || parsed.policy_version !== POLICY_ENGINE_VERSION) {
        throw new GuardrailError('Rust policy engine response version mismatch.', 'NATIVE_ENGINE_ERROR');
      }
      return parsed;
    },
  };
}
