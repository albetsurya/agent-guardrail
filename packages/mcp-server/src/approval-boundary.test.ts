import { describe, expect, it } from 'vitest';
import { ApprovalRequiredError } from '@agent-guardrail/core';
import { rejectMcpHumanApproval } from './index.js';

describe('MCP human approval boundary', () => {
  it.each(['approve_brief', 'approve_scope', 'decide_change'])(
    '%s fails closed with APPROVAL_REQUIRED',
    (action) => {
      try {
        rejectMcpHumanApproval(action);
        throw new Error('Expected MCP approval to be rejected.');
      } catch (error) {
        expect(error).toBeInstanceOf(ApprovalRequiredError);
        expect((error as ApprovalRequiredError).code).toBe('APPROVAL_REQUIRED');
        expect((error as Error).message).toContain('interactive AgentGuardrail CLI');
      }
    },
  );
});
