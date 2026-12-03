import { ApprovalRequiredError } from '@agent-guardrail/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { projectToolInputSchema, scopeGuardToolInputSchema } from './approval-schemas.js';

let rejectMcpHumanApproval: (action: string) => never;

beforeAll(async () => {
  vi.stubEnv('AGENT_GUARDRAIL_MCP_NO_AUTOSTART', '1');
  ({ rejectMcpHumanApproval } = await import('./index.js'));
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe('MCP human approval boundary', () => {
  it.each(['approve_brief', 'approve_scope', 'decide_change'])('%s fails closed with APPROVAL_REQUIRED', (action) => {
    try {
      rejectMcpHumanApproval(action);
      throw new Error('Expected MCP approval to be rejected.');
    } catch (error) {
      expect(error).toBeInstanceOf(ApprovalRequiredError);
      expect((error as ApprovalRequiredError).code).toBe('APPROVAL_REQUIRED');
      expect((error as Error).message).toContain('interactive AgentGuardrail CLI');
    }
  });
});

describe('MCP approval input schemas', () => {
  it('does not pass caller-supplied approval claims into project actions', () => {
    expect(projectToolInputSchema.parse({ action: 'approve_brief', user_confirmed: true })).toEqual({
      action: 'approve_brief',
    });
    expect(projectToolInputSchema.parse({ action: 'approve_scope', user_confirmed: true })).toEqual({
      action: 'approve_scope',
    });
    expect(
      projectToolInputSchema.parse({
        action: 'initialize',
        name: 'Replacement',
        overwrite: true,
        user_confirmed: true,
      }),
    ).toEqual({ action: 'initialize', name: 'Replacement', overwrite: true });
  });

  it('does not pass caller-supplied approval claims into scope decisions', () => {
    expect(
      scopeGuardToolInputSchema.parse({
        action: 'decide_change',
        proposal_id: 'SCP-1',
        decision: 'approved',
        user_confirmed: true,
      }),
    ).toEqual({ action: 'decide_change', proposal_id: 'SCP-1', decision: 'approved' });
  });
});
