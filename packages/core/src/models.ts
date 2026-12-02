import { randomUUID } from 'node:crypto';
import { z } from 'zod';

export const utcNow = (): string => new Date().toISOString();
export const newId = (prefix: string): string =>
  `${prefix}-${randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase()}`;

export const ProjectSchema = z
  .object({
    schema_version: z.literal(1).default(1),
    id: z.string().default(() => newId('PRJ')),
    name: z.string().trim().min(1).max(100),
    status: z.enum(['active', 'paused', 'completed']).default('active'),
    created_at: z.string().default(utcNow),
    updated_at: z.string().default(utcNow),
    revision: z.number().int().positive().default(1),
  })
  .strict();

export const BriefSchema = z
  .object({
    schema_version: z.literal(1).default(1),
    status: z.enum(['draft', 'approved']).default('draft'),
    outcome: z.string().default(''),
    target_user: z.string().default(''),
    problem: z.string().default(''),
    proposed_solution: z.string().default(''),
    primary_journey: z.array(z.string()).default([]),
    success_criteria: z.array(z.string()).default([]),
    constraints: z.array(z.string()).default([]),
    assumptions: z.array(z.string()).default([]),
    open_questions: z.array(z.string()).default([]),
    updated_at: z.string().default(utcNow),
    revision: z.number().int().positive().default(1),
  })
  .strict();

export const ScopeSchema = z
  .object({
    schema_version: z.literal(1).default(1),
    status: z.enum(['draft', 'approved']).default('draft'),
    in_scope: z.array(z.string()).default([]),
    non_goals: z.array(z.string()).default([]),
    deferred: z.array(z.string()).default([]),
    version: z.number().int().positive().default(1),
    updated_at: z.string().default(utcNow),
  })
  .strict();

export const MilestoneSchema = z
  .object({
    schema_version: z.literal(1).default(1),
    id: z.string().default(() => newId('MIL')),
    title: z.string().trim().min(1).max(160),
    outcome: z.string().trim().min(1),
    order: z.number().int().positive(),
    status: z.enum(['planned', 'active', 'completed', 'cancelled']).default('planned'),
    dependencies: z.array(z.string()).default([]),
    created_at: z.string().default(utcNow),
    updated_at: z.string().default(utcNow),
    revision: z.number().int().positive().default(1),
  })
  .strict();

export const CriterionSchema = z
  .object({
    id: z.string().default(() => newId('AC')),
    description: z.string().trim().min(1),
    required: z.boolean().default(true),
    status: z.enum(['pending', 'satisfied', 'not_satisfied']).default('pending'),
  })
  .strict();

export const ReopenRecordSchema = z
  .object({
    reason: z.string().trim().min(1),
    reopened_at: z.string().default(utcNow),
  })
  .strict();

export const TaskSchema = z
  .object({
    schema_version: z.literal(1).default(1),
    id: z.string().default(() => newId('TASK')),
    title: z.string().trim().min(1).max(160),
    objective: z.string().trim().min(1),
    why: z.string().default(''),
    milestone: z.string().default('MVP'),
    status: z.enum(['backlog', 'ready', 'in_progress', 'review', 'blocked', 'done', 'cancelled']).default('ready'),
    allowed_paths: z.array(z.string()).default([]),
    acceptance_criteria: z.array(CriterionSchema).default([]),
    verification_plan: z.array(z.string()).default([]),
    risk: z.enum(['low', 'medium', 'high']).default('low'),
    dependencies: z.array(z.string()).default([]),
    reopen_history: z.array(ReopenRecordSchema).default([]),
    created_at: z.string().default(utcNow),
    updated_at: z.string().default(utcNow),
    revision: z.number().int().positive().default(1),
  })
  .strict();

export const DecisionSchema = z
  .object({
    schema_version: z.literal(1).default(1),
    id: z.string().default(() => newId('DEC')),
    title: z.string().trim().min(1).max(160),
    context: z.string().trim().min(1),
    alternatives: z.array(z.string().trim().min(1)).default([]),
    rationale: z.string().trim().min(1),
    consequences: z.array(z.string().trim().min(1)).default([]),
    author: z.string().trim().min(1).default('human'),
    supersedes_id: z.string().nullable().default(null),
    created_at: z.string().default(utcNow),
  })
  .strict();

export const ScopeProposalSchema = z
  .object({
    schema_version: z.literal(1).default(1),
    id: z.string().default(() => newId('SCOPE')),
    title: z.string().trim().min(1).max(160),
    reason: z.string().trim().min(1),
    impact: z.string().default(''),
    proposed_delta: z
      .array(
        z
          .string()
          .refine((value) => value.trim().length > 0, 'Proposed scope items must not be blank.')
          .refine(
            (value) => Buffer.byteLength(value, 'utf8') <= 4_096,
            'Proposed scope items must be at most 4096 UTF-8 bytes.',
          ),
      )
      .max(128, 'A scope proposal can contain at most 128 items.')
      .default([]),
    status: z.enum(['pending_approval', 'approved', 'rejected', 'deferred']).default('pending_approval'),
    created_at: z.string().default(utcNow),
    decided_at: z.string().nullable().default(null),
    decision_note: z.string().default(''),
    revision: z.number().int().positive().default(1),
  })
  .strict();

export const AlignmentCheckSchema = z
  .object({
    schema_version: z.literal(1).default(1),
    id: z.string().default(() => newId('ALIGN')),
    request_summary: z.string().trim().min(1),
    status: z.enum(['aligned', 'needs_clarification', 'scope_change']),
    rationale: z.string().trim().min(1),
    impact: z.string().default(''),
    proposal_id: z.string().nullable().default(null),
    created_at: z.string().default(utcNow),
  })
  .strict();

export const VerificationProvenanceSchema = z.enum(['agent_reported', 'host_observed', 'human_confirmed']);
export type VerificationProvenance = z.infer<typeof VerificationProvenanceSchema>;

export const VerificationSchema = z
  .object({
    schema_version: z.literal(1).default(1),
    id: z.string().default(() => newId('VER')),
    task_id: z.string().min(1),
    method: z.string().trim().min(1),
    result: z.enum(['passed', 'failed', 'not_run', 'human_confirmed']),
    provenance: VerificationProvenanceSchema.default('agent_reported'),
    evidence: z.string().trim().min(1),
    command: z.string().trim().min(1).optional(),
    exit_code: z.number().int().optional(),
    output_excerpt: z.string().trim().min(1).max(4000).optional(),
    recorded_at: z.string().default(utcNow),
  })
  .strict();

export type VerificationTrustLevel = 'host_observed' | 'human_confirmed' | 'agent_reported_only' | 'unverified';

export interface VerificationSummary {
  task_id: string;
  trust_level: VerificationTrustLevel;
  total_records: number;
  passing_records: number;
  host_observed_passes: number;
  human_confirmed_records: number;
  agent_reported_passes: number;
  latest_recorded_at: string | null;
  advisory: string;
}

export const HandoffSchema = z
  .object({
    schema_version: z.literal(1).default(1),
    id: z.string().default(() => newId('HANDOFF')),
    summary: z.string().trim().min(1),
    completed: z.array(z.string()).default([]),
    blockers: z.array(z.string()).default([]),
    files_changed: z.array(z.string()).default([]),
    checks: z.array(z.string()).default([]),
    next_action: z.string().trim().min(1),
    created_at: z.string().default(utcNow),
  })
  .strict();

export type Project = z.infer<typeof ProjectSchema>;
export type Brief = z.infer<typeof BriefSchema>;
export type Scope = z.infer<typeof ScopeSchema>;
export type Milestone = z.infer<typeof MilestoneSchema>;
export type Criterion = z.infer<typeof CriterionSchema>;
export type ReopenRecord = z.infer<typeof ReopenRecordSchema>;
export type Task = z.infer<typeof TaskSchema>;
export type Decision = z.infer<typeof DecisionSchema>;
export type DecisionView = Decision & { status: 'accepted' | 'superseded'; superseded_by: string | null };
export type ScopeProposal = z.infer<typeof ScopeProposalSchema>;
export type AlignmentCheck = z.infer<typeof AlignmentCheckSchema>;
export type Verification = z.infer<typeof VerificationSchema>;
export type Handoff = z.infer<typeof HandoffSchema>;

export interface NextActionRecommendation {
  task_id: string;
  title: string;
  objective: string;
  milestone: string;
  status: Task['status'];
  rationale: string;
}

export interface DoctorIssue {
  file: string;
  code: string;
  message: string;
  backup_path?: string;
}

export interface DoctorReport {
  ok: boolean;
  message: string;
  state_dir?: string;
  issues?: DoctorIssue[];
}
