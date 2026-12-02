import assert from 'node:assert/strict';
import { loadNativeEngine } from '../packages/native/index.js';

const native = loadNativeEngine();
const info = JSON.parse(native.nativeEngineInfo());

assert.equal(info.engine, 'agent-guardrail-rust');
assert.equal(info.contract_version, 1);
assert.equal(info.policy_version, 1);

const request = {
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

const response = JSON.parse(native.evaluatePolicy(JSON.stringify(request)));
assert.equal(response.outcome, 'ALLOW');
assert.equal(response.reason_code, 'ALLOWED');
assert.equal(response.contract_version, 1);
assert.equal(response.policy_version, 1);

process.stdout.write('NAPI native integration smoke test passed.\n');
