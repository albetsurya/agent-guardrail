import assert from 'node:assert/strict';
import { createNativePolicyEngine } from '../packages/core/dist/native-policy-engine.js';
import { loadNativeEngine } from '../packages/native/index.js';

const native = loadNativeEngine();
const info = JSON.parse(native.nativeEngineInfo());

assert.equal(info.engine, 'agent-guardrail-rust');
assert.equal(info.contract_version, 1);
assert.equal(info.policy_version, 1);

const baseRequest = {
  contract_version: 1,
  policy_version: 1,
  operation: 'apply_scope_change',
  scope_status: 'approved',
  scope_version: 4,
  expected_scope_version: 4,
  proposal: {
    proposal_id: 'SCOPE-12345678',
    proposal_revision: 2,
    status: 'pending_approval',
  },
  approval: {
    decision: 'approved',
    source: 'interactive_cli',
    proposal_id: 'SCOPE-12345678',
    proposal_revision: 2,
    scope_version: 4,
  },
  proposed_delta: ['Add reporting'],
};

function evaluate(overrides = {}) {
  return JSON.parse(native.evaluatePolicy(JSON.stringify({ ...baseRequest, ...overrides })));
}

const allowed = evaluate();
assert.equal(allowed.outcome, 'ALLOW');
assert.equal(allowed.reason_code, 'ALLOWED');
assert.equal(allowed.scope_version, 4);
assert.equal(allowed.proposal_id, 'SCOPE-12345678');

const missingApproval = evaluate({ approval: null });
assert.equal(missingApproval.outcome, 'REQUIRE_APPROVAL');
assert.equal(missingApproval.reason_code, 'APPROVAL_REQUIRED');

const staleProposal = evaluate({
  approval: { ...baseRequest.approval, proposal_revision: 1 },
});
assert.equal(staleProposal.outcome, 'DENY');
assert.equal(staleProposal.reason_code, 'STALE_PROPOSAL_REVISION');

const staleScope = evaluate({ expected_scope_version: 3 });
assert.equal(staleScope.outcome, 'DENY');
assert.equal(staleScope.reason_code, 'STALE_SCOPE_REVISION');

const coreEngine = createNativePolicyEngine();
const coreResponse = coreEngine.evaluate({
  contract_version: 1,
  policy_version: 1,
  operation: 'propose_scope_change',
  scope_status: 'approved',
  scope_version: 4,
  expected_scope_version: 4,
  proposal: null,
  approval: null,
  proposed_delta: ['Core adapter smoke test'],
});
assert.equal(coreResponse.outcome, 'ALLOW');
assert.equal(coreResponse.scope_version, 4);

process.stdout.write('NAPI and Core native policy integration smoke test passed.\\n');
