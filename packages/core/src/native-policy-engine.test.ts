import { describe, expect, it, vi } from 'vitest';
import { GuardrailError } from './errors.js';
import { createNativePolicyEngine, type NativePolicyRequest } from './native-policy-engine.js';

const request: NativePolicyRequest = {
  contract_version: 1,
  policy_version: 1,
  operation: 'propose_scope_change',
  scope_status: 'approved',
  scope_version: 4,
  expected_scope_version: 4,
  proposal: null,
  approval: null,
  proposed_delta: ['Add reporting'],
};

const response = {
  contract_version: 1,
  policy_version: 1,
  outcome: 'ALLOW',
  reason_code: 'ALLOWED',
  explanation_key: 'scope.proposal.creation_allowed',
  approval_required: false,
  scope_version: 4,
  proposal_id: null,
};

describe('createNativePolicyEngine', () => {
  it('fails closed when the native module cannot be loaded', () => {
    expect(() =>
      createNativePolicyEngine(() => {
        throw new Error('binary missing');
      }),
    ).toThrowError(
      expect.objectContaining<Partial<GuardrailError>>({ code: 'NATIVE_ENGINE_UNAVAILABLE' }),
    );
  });

  it('serializes the request and parses the native policy response', () => {
    const evaluatePolicy = vi.fn(() => JSON.stringify(response));
    const engine = createNativePolicyEngine(() => ({
      evaluatePolicy,
      nativeEngineInfo: () => '{"contract_version":1,"policy_version":1}',
    }));

    expect(engine.evaluate(request)).toEqual(response);
    expect(evaluatePolicy).toHaveBeenCalledWith(JSON.stringify(request));
  });

  it('rejects malformed native response JSON', () => {
    const engine = createNativePolicyEngine(() => ({
      evaluatePolicy: () => '{',
      nativeEngineInfo: () => '{}',
    }));

    expect(() => engine.evaluate(request)).toThrowError(
      expect.objectContaining({ code: 'NATIVE_ENGINE_ERROR' }),
    );
  });

  it('rejects native responses that do not match the versioned contract', () => {
    const engine = createNativePolicyEngine(() => ({
      evaluatePolicy: () => JSON.stringify({ outcome: 'ALLOW' }),
      nativeEngineInfo: () => '{}',
    }));

    expect(() => engine.evaluate(request)).toThrowError(
      expect.objectContaining({ code: 'NATIVE_ENGINE_ERROR' }),
    );
  });
});
