import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { policyEngineFactory } = vi.hoisted(() => ({
  policyEngineFactory: vi.fn(),
}));

vi.mock('../native-policy-engine.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../native-policy-engine.js')>();
  return {
    ...actual,
    createNativePolicyEngine: () => policyEngineFactory(),
  };
});

vi.mock('../approval.js', () => ({
  requireCoreTerminalApproval: vi.fn().mockResolvedValue(undefined),
}));

import { requireCoreTerminalApproval } from '../approval.js';
import { GuardrailError, ProjectStore } from '../index.js';
import type { NativePolicyRequest, NativePolicyResponse, PolicyEnginePort } from '../native-policy-engine.js';

function engineWith(decide: (request: NativePolicyRequest) => NativePolicyResponse): PolicyEnginePort {
  return { evaluate: vi.fn(decide) };
}

function allowed(request: NativePolicyRequest): NativePolicyResponse {
  return {
    contract_version: 1,
    policy_version: 1,
    outcome: 'ALLOW',
    reason_code: 'ALLOWED',
    explanation_key: 'scope.change.policy_checks_passed',
    approval_required: false,
    scope_version: request.scope_version,
    proposal_id: request.proposal?.proposal_id ?? null,
  };
}

describe('AlignmentService Rust policy integration', () => {
  let root: string;
  let store: ProjectStore;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'agent-guardrail-rust-policy-'));
    store = new ProjectStore(root);
    await store.initialize('Policy integration test');
  });

  afterEach(async () => {
    vi.mocked(requireCoreTerminalApproval).mockReset();
    vi.mocked(requireCoreTerminalApproval).mockResolvedValue(undefined);
    policyEngineFactory.mockReset();
    await rm(root, { recursive: true, force: true });
  });

  it('evaluates normalized proposal and apply contexts before persisting a scope change', async () => {
    await store.saveScope(['Authentication'], ['Payments']);
    const baseline = await store.approveScope();
    const policy = engineWith(allowed);
    policyEngineFactory.mockReturnValue(policy);

    const proposal = await store.proposeScopeChange(
      'Add reporting',
      'Reporting was not in the approved MVP.',
      'Adds a reporting surface.',
      ['Reporting dashboard'],
    );
    const approved = await store.decideScopeChange(proposal.id, 'approved', 'Confirmed', proposal.revision);

    expect(approved.status).toBe('approved');
    expect(policy.evaluate).toHaveBeenCalledTimes(2);
    expect(policy.evaluate).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        operation: 'propose_scope_change',
        scope_status: 'approved',
        scope_version: baseline.version,
        proposed_delta: ['Reporting dashboard'],
        approval: null,
      }),
    );
    expect(policy.evaluate).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        operation: 'apply_scope_change',
        scope_version: baseline.version,
        expected_scope_version: baseline.version,
        proposal: expect.objectContaining({
          proposal_id: proposal.id,
          proposal_revision: proposal.revision,
          status: 'pending_approval',
        }),
        approval: {
          decision: 'approved',
          source: 'interactive_cli',
          proposal_id: proposal.id,
          proposal_revision: proposal.revision,
          scope_version: baseline.version,
        },
      }),
    );
    expect(await store.scope()).toMatchObject({
      status: 'approved',
      in_scope: ['Authentication', 'Reporting dashboard'],
      version: baseline.version + 1,
    });
  });

  it('fails closed when Rust denies the apply transition and leaves canonical state unchanged', async () => {
    await store.saveScope(['Authentication'], ['Payments']);
    await store.approveScope();
    const policy = engineWith((request) =>
      request.operation === 'apply_scope_change'
        ? {
            ...allowed(request),
            outcome: 'DENY',
            reason_code: 'STALE_SCOPE_REVISION',
            explanation_key: 'scope.revision.stale',
          }
        : allowed(request),
    );
    policyEngineFactory.mockReturnValue(policy);
    const proposal = await store.proposeScopeChange('Add reporting', 'Reason', '', ['Reporting']);

    await expect(
      store.decideScopeChange(proposal.id, 'approved', 'Confirmed', proposal.revision),
    ).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
    expect(await store.listProposals('pending_approval')).toHaveLength(1);
    expect(await store.scope()).toMatchObject({ in_scope: ['Authentication'] });
  });

  it('rejects a mismatched Rust response before any protected state mutation', async () => {
    await store.saveScope(['Authentication'], ['Payments']);
    await store.approveScope();
    const policy = engineWith((request) =>
      request.operation === 'apply_scope_change'
        ? { ...allowed(request), scope_version: request.scope_version + 1 }
        : allowed(request),
    );
    policyEngineFactory.mockReturnValue(policy);
    const proposal = await store.proposeScopeChange('Add reporting', 'Reason', '', ['Reporting']);

    await expect(
      store.decideScopeChange(proposal.id, 'approved', 'Confirmed', proposal.revision),
    ).rejects.toMatchObject({
      code: 'NATIVE_ENGINE_ERROR',
    });
    expect(await store.listProposals('pending_approval')).toHaveLength(1);
    expect(await store.scope()).toMatchObject({ in_scope: ['Authentication'] });
  });

  it('does not invoke the evaluator or mutate state when terminal approval is denied', async () => {
    await store.saveScope(['Authentication'], ['Payments']);
    await store.approveScope();
    const policy = engineWith(allowed);
    policyEngineFactory.mockReturnValue(policy);
    const proposal = await store.proposeScopeChange('Add reporting', 'Reason', '', ['Reporting']);
    vi.mocked(requireCoreTerminalApproval).mockRejectedValueOnce(
      new GuardrailError('Approval denied', 'APPROVAL_REQUIRED'),
    );

    await expect(
      store.decideScopeChange(proposal.id, 'approved', 'Confirmed', proposal.revision),
    ).rejects.toMatchObject({
      code: 'APPROVAL_REQUIRED',
    });
    expect(policy.evaluate).toHaveBeenCalledTimes(1);
    expect(await store.listProposals('pending_approval')).toHaveLength(1);
    expect(await store.scope()).toMatchObject({ in_scope: ['Authentication'] });
  });
});
