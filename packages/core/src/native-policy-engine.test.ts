import { describe, expect, it, vi } from 'vitest';
import {
  createNativePolicyEngine,
  type NativePolicyRequest,
  POLICY_CONTRACT_VERSION,
  POLICY_ENGINE_VERSION,
} from './native-policy-engine.js';

const request: NativePolicyRequest = {
  contract_version: POLICY_CONTRACT_VERSION,
  policy_version: POLICY_ENGINE_VERSION,
  operation: 'propose_scope_change',
  scope_status: 'approved',
  scope_version: 4,
  expected_scope_version: 4,
  proposal: null,
  approval: null,
  proposed_delta: ['Add reporting'],
};

const response = {
  contract_version: POLICY_CONTRACT_VERSION,
  policy_version: POLICY_ENGINE_VERSION,
  outcome: 'ALLOW',
  reason_code: 'ALLOWED',
  explanation_key: 'scope.proposal.creation_allowed',
  approval_required: false,
  scope_version: 4,
  proposal_id: null,
};

function native(
  evaluatePolicy: () => string,
  info = {
    contract_version: POLICY_CONTRACT_VERSION,
    policy_version: POLICY_ENGINE_VERSION,
    engine: 'agent-guardrail-rust',
  },
) {
  return {
    evaluatePolicy: vi.fn(evaluatePolicy),
    nativeEngineInfo: () => JSON.stringify(info),
  };
}

describe('createNativePolicyEngine', () => {
  it('fails closed when the native module cannot be loaded', () => {
    expect(() =>
      createNativePolicyEngine(() => {
        throw new Error('binary missing');
      }),
    ).toThrowError(expect.objectContaining({ code: 'NATIVE_ENGINE_UNAVAILABLE' }));
  });

  it('serializes the request and parses the native policy response', () => {
    const evaluatePolicy = vi.fn(() => JSON.stringify(response));
    const engine = createNativePolicyEngine(() => native(evaluatePolicy));

    expect(engine.evaluate(request)).toEqual(response);
    expect(evaluatePolicy).toHaveBeenCalledWith(JSON.stringify(request));
  });

  it('rejects malformed native response JSON', () => {
    const engine = createNativePolicyEngine(() => native(() => '{'));
    expect(() => engine.evaluate(request)).toThrowError(expect.objectContaining({ code: 'NATIVE_ENGINE_ERROR' }));
  });

  it('rejects native responses that do not match the versioned contract', () => {
    const engine = createNativePolicyEngine(() => native(() => JSON.stringify({ outcome: 'ALLOW' })));
    expect(() => engine.evaluate(request)).toThrowError(expect.objectContaining({ code: 'NATIVE_ENGINE_ERROR' }));
  });

  it('rejects an incompatible native engine before evaluating requests', () => {
    const evaluatePolicy = vi.fn(() => JSON.stringify(response));
    expect(() =>
      createNativePolicyEngine(() =>
        native(evaluatePolicy, { contract_version: 1, policy_version: 999, engine: 'agent-guardrail-rust' }),
      ),
    ).toThrowError(expect.objectContaining({ code: 'NATIVE_ENGINE_ERROR' }));
    expect(evaluatePolicy).not.toHaveBeenCalled();
  });

  it('rejects a native response with a mismatched policy version', () => {
    const engine = createNativePolicyEngine(() =>
      native(() => JSON.stringify({ ...response, policy_version: POLICY_ENGINE_VERSION + 1 })),
    );
    expect(() => engine.evaluate(request)).toThrowError(expect.objectContaining({ code: 'NATIVE_ENGINE_ERROR' }));
  });
});
