import * as z from 'zod/v4';

const alignmentStatusSchema = z.enum(['aligned', 'needs_clarification', 'scope_change']);
const decisionSchema = z.enum(['approved', 'rejected', 'deferred']);

export const projectToolInputSchema = z\n  .object({
      action: z.enum(['initialize', 'save_brief', 'approve_brief', 'save_scope', 'approve_scope']),
      name: z.string().min(1).max(100).optional(),
      overwrite: z.boolean().optional(),
      outcome: z.string().optional(),
      target_user: z.string().optional(),
      problem: z.string().optional(),
      proposed_solution: z.string().optional(),
      primary_journey: z.array(z.string()).optional(),
      success_criteria: z.array(z.string()).optional(),
      constraints: z.array(z.string()).optional(),
      assumptions: z.array(z.string()).optional(),
      open_questions: z.array(z.string()).optional(),
      in_scope: z.array(z.string()).optional(),
      non_goals: z.array(z.string()).optional(),
      deferred: z.array(z.string()).optional(),
      expected_revision: z.number().int().positive().optional(),
    expected_version: z.number().int().positive().optional(),
  })
  .strict();

export const scopeGuardToolInputSchema = z\n  .object({
      action: z.enum(['check_alignment', 'propose_change', 'decide_change', 'record_decision']),
      request_summary: z.string().min(1).optional(),
      status: alignmentStatusSchema.optional(),
      rationale: z.string().min(1).optional(),
      impact: z.string().optional(),
      proposed_delta: z.array(z.string()).optional(),
      title: z.string().min(1).max(160).optional(),
      reason: z.string().min(1).optional(),
      proposal_id: z.string().min(1).optional(),
      decision: decisionSchema.optional(),
      note: z.string().optional(),
      expected_revision: z.number().int().positive().optional(),
      context: z.string().min(1).optional(),
      alternatives: z.array(z.string()).optional(),
      consequences: z.array(z.string()).optional(),
      author: z.string().optional(),
      supersedes_id: z.string().optional(),
    idempotency_key: z.string().min(1).max(128).optional(),
  })
  .strict();
