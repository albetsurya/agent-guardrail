import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const installed = process.argv[2] === '--installed';
const version = process.argv[3];
if (installed) assert.ok(version, 'Pass the expected installed version.');

const { createNativePolicyEngine } = installed
  ? await import('@agent-guardrail/core')
  : await import('../packages/core/dist/native-policy-engine.js');
const { loadNativeEngine } = installed
  ? await import('@agent-guardrail/native')
  : await import('../packages/native/index.js');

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

process.stdout.write('NAPI and Core native policy integration smoke test passed.\n');

if (installed) {
  const cliDir = new URL('./node_modules/@agent-guardrail/cli/', import.meta.url);
  const mcpDir = new URL('./node_modules/@agent-guardrail/mcp-server/', import.meta.url);
  const cli = JSON.parse(readFileSync(new URL('package.json', cliDir), 'utf8'));
  const mcp = JSON.parse(readFileSync(new URL('package.json', mcpDir), 'utf8'));
  const cliEntry = fileURLToPath(new URL(cli.bin['agent-guard'], cliDir));
  const mcpEntry = fileURLToPath(new URL(mcp.bin['agent-guardrail-mcp'], mcpDir));

  const cliVersion = execFileSync(process.execPath, [cliEntry, '--version'], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(cliVersion.trim(), version);

  const initialize = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'release-smoke', version } },
  };
  const mcpOutput = execFileSync(process.execPath, [mcpEntry], {
    input: `${JSON.stringify(initialize)}\n`,
    encoding: 'utf8',
    timeout: 10_000,
  });
  const response = mcpOutput
    .trim()
    .split(/\r?\n/)
    .map(JSON.parse)
    .find((message) => message.id === initialize.id);
  assert.equal(response?.result?.serverInfo?.version, version, mcpOutput);
  process.stdout.write(`Installed CLI and MCP server both reported v${version}.\n`);
}
