import {
  type AlignmentCheck,
  type AuditReport,
  type Brief,
  type DecisionView,
  type DoctorReport,
  GuardrailError,
  type Handoff,
  type Milestone,
  type NextActionRecommendation,
  type Project,
  type ProjectInventory,
  type Scope,
  type ScopeProposal,
  type Task,
  type Verification,
} from '@agent-guardrail/core';

export function exitCodeForError(error: unknown): number {
  if (!(error instanceof GuardrailError)) return 1;
  switch (error.code) {
    case 'VALIDATION_ERROR':
      return 2;
    case 'APPROVAL_REQUIRED':
      return 3;
    case 'CORRUPT_PROJECT_STATE':
      return 4;
    default:
      return 1;
  }
}

export function exitCodeForDoctor(report: DoctorReport): number {
  if (report.ok) return 0;
  if (report.issues?.some((issue) => issue.code === 'CORRUPT_PROJECT_STATE')) {
    return 4;
  }
  return 1;
}

export function formatProject(project: Project): string {
  return `Initialized AgentGuardrail project "${project.name}" (${project.id}) [status: ${project.status}].`;
}

export function formatDoctor(report: DoctorReport, verbose = false): string {
  if (report.ok) {
    return verbose && report.state_dir ? `OK: ${report.message} (${report.state_dir})` : `OK: ${report.message}`;
  }
  const lines = [`FAIL: ${report.message}`];
  for (const issue of report.issues ?? []) {
    lines.push(`- [${issue.code}] ${issue.file}: ${issue.message}`);
    if (issue.backup_path) {
      lines.push(`  Backup: ${issue.backup_path}`);
    }
  }
  return lines.join('\n');
}

export function formatBrief(brief: Brief): string {
  const lines = [
    `Project Brief [${brief.status}] (rev ${brief.revision})`,
    `Outcome: ${brief.outcome || '(not set)'}`,
    `Target User: ${brief.target_user || '(not set)'}`,
    `Problem: ${brief.problem || '(not set)'}`,
  ];
  if (brief.proposed_solution) lines.push(`Proposed Solution: ${brief.proposed_solution}`);
  if (brief.primary_journey.length > 0) lines.push(`Primary Journey: ${brief.primary_journey.join(' -> ')}`);
  if (brief.success_criteria.length > 0) lines.push(`Success Criteria: ${brief.success_criteria.join('; ')}`);
  if (brief.constraints.length > 0) lines.push(`Constraints: ${brief.constraints.join('; ')}`);
  if (brief.assumptions.length > 0) lines.push(`Assumptions: ${brief.assumptions.join('; ')}`);
  if (brief.open_questions.length > 0) lines.push(`Open Questions: ${brief.open_questions.join('; ')}`);
  return lines.join('\n');
}

export function formatScope(scope: Scope, proposals: ScopeProposal[] = []): string {
  const lines = [
    `Scope [${scope.status}] (v${scope.version})`,
    `In Scope (${scope.in_scope.length}): ${scope.in_scope.length > 0 ? scope.in_scope.join(', ') : '(none)'}`,
    `Non-Goals (${scope.non_goals.length}): ${scope.non_goals.length > 0 ? scope.non_goals.join(', ') : '(none)'}`,
    `Deferred (${scope.deferred.length}): ${scope.deferred.length > 0 ? scope.deferred.join(', ') : '(none)'}`,
  ];
  if (proposals.length > 0) {
    lines.push('Pending Proposals:');
    for (const p of proposals) {
      lines.push(`- ${p.id} [${p.status}] ${p.title}: ${p.reason}`);
    }
  }
  return lines.join('\n');
}

export function formatMilestones(milestones: Milestone[]): string {
  if (milestones.length === 0) return 'No milestones defined yet.';
  return milestones.map((m) => `${m.order}. ${m.id} [${m.status}] ${m.title} — ${m.outcome}`).join('\n');
}

export function formatTasks(tasks: Task[]): string {
  if (tasks.length === 0) return 'No tasks found.';
  return tasks.map((t) => `${t.id} [${t.status}] (${t.milestone}) ${t.title}`).join('\n');
}

export function formatTaskDetail(task: Task, verifications: Verification[] = [], verbose = false): string {
  const lines = [
    `${task.id}: ${task.title} [${task.status}] (rev ${task.revision})`,
    `Milestone: ${task.milestone} | Risk: ${task.risk}`,
    `Objective: ${task.objective}`,
  ];
  if (task.why) lines.push(`Why: ${task.why}`);
  if (task.dependencies.length > 0) lines.push(`Dependencies: ${task.dependencies.join(', ')}`);
  if (task.allowed_paths.length > 0) lines.push(`Allowed Paths: ${task.allowed_paths.join(', ')}`);
  lines.push('Acceptance Criteria:');
  for (const c of task.acceptance_criteria) {
    lines.push(`- ${c.id} [${c.status}${c.required ? ', required' : ''}]: ${c.description}`);
  }
  lines.push(`Verification Plan: ${task.verification_plan.join('; ')}`);
  if (verifications.length > 0 || verbose) {
    lines.push(`Verification Evidence (${verifications.length}):`);
    for (const v of verifications) {
      lines.push(`- ${v.id} [${v.result}] (${v.method}): ${v.evidence}`);
    }
  }
  return lines.join('\n');
}

export function formatNextAction(next: NextActionRecommendation | null): string {
  if (!next) return 'No ready unblocked task. Define the next small task or resolve blockers.';
  return `Next Action: ${next.task_id} — ${next.title}\nObjective: ${next.objective}\nMilestone: ${next.milestone} | Status: ${next.status}\nWhy next: ${next.rationale}`;
}

export function formatDecisions(decisions: DecisionView[]): string {
  if (decisions.length === 0) return 'No recorded decisions yet.';
  return decisions
    .map((d) => {
      const suffix = d.superseded_by ? ` -> superseded by ${d.superseded_by}` : '';
      return `${d.id} [${d.status}${suffix}] ${d.title}\n  Rationale: ${d.rationale}`;
    })
    .join('\n');
}

export function formatAlignmentResult(result: { alignment: AlignmentCheck; proposal: ScopeProposal | null }): string {
  const lines = [
    `Alignment Check ${result.alignment.id}: ${result.alignment.status}`,
    `Summary: ${result.alignment.request_summary}`,
    `Rationale: ${result.alignment.rationale}`,
  ];
  if (result.proposal) {
    lines.push(`Created Scope Proposal ${result.proposal.id} [${result.proposal.status}]: ${result.proposal.title}`);
  }
  return lines.join('\n');
}

export function formatHandoff(handoff: Handoff | null): string {
  if (!handoff) return 'No session handoffs recorded yet.';
  const lines = [
    `Session Handoff ${handoff.id} (${handoff.created_at})`,
    `Summary: ${handoff.summary}`,
    `Next Action: ${handoff.next_action}`,
  ];
  if (handoff.completed.length > 0) lines.push(`Completed: ${handoff.completed.join('; ')}`);
  if (handoff.blockers.length > 0) lines.push(`Blockers: ${handoff.blockers.join('; ')}`);
  if (handoff.files_changed.length > 0) lines.push(`Files Changed: ${handoff.files_changed.join(', ')}`);
  if (handoff.checks.length > 0) lines.push(`Checks: ${handoff.checks.join('; ')}`);
  return lines.join('\n');
}

export function formatCompass(compass: Record<string, unknown>, verbose = false): string {
  const project = compass.project as Project;
  const brief = compass.brief as Brief;
  const scope = compass.scope as Scope;
  const active = compass.active_task as Task | null;
  const next = compass.next_action as NextActionRecommendation | null;
  const counts = (compass.task_counts ?? {}) as Record<string, number>;
  const pendingProposals = Number(compass.pending_scope_proposals ?? 0);

  const lines = [
    `AgentGuardrail — ${project.name} (${project.status})`,
    `Goal: ${brief.outcome || '(not defined yet)'} [brief: ${brief.status}]`,
    `Target User: ${brief.target_user || '(not defined yet)'}`,
    `Scope [${scope.status}]: ${scope.in_scope.length} in-scope, ${scope.non_goals.length} non-goals, ${pendingProposals} pending proposals`,
    `Tasks: ready=${counts.ready ?? 0}, in_progress=${counts.in_progress ?? 0}, review=${counts.review ?? 0}, blocked=${counts.blocked ?? 0}, done=${counts.done ?? 0}`,
  ];
  if (active) {
    lines.push(`Active Task: ${active.id} — ${active.title}`);
  }
  lines.push(formatNextAction(next));
  if (verbose && brief.open_questions.length > 0) {
    lines.push(`Open Questions: ${brief.open_questions.join('; ')}`);
  }
  return lines.join('\n');
}

export function formatMarkdownExport(data: {
  project: Project;
  brief: Brief;
  scope: Scope;
  milestones: Milestone[];
  tasks: Task[];
  decisions: DecisionView[];
  latestHandoff: Handoff | null;
}): string {
  const lines: string[] = [
    `# ${data.project.name} — AgentGuardrail Export`,
    '',
    `Status: ${data.project.status} | Project ID: ${data.project.id}`,
    '',
    '## Project Brief',
    `- Status: ${data.brief.status} (revision ${data.brief.revision})`,
    `- Outcome: ${data.brief.outcome || '(not set)'}`,
    `- Target User: ${data.brief.target_user || '(not set)'}`,
    `- Problem: ${data.brief.problem || '(not set)'}`,
    '',
    '## Scope Boundary',
    `- Status: ${data.scope.status} (version ${data.scope.version})`,
    '- In Scope:',
    ...(data.scope.in_scope.length > 0 ? data.scope.in_scope.map((item) => `  - ${item}`) : ['  - (none)']),
    '- Non-Goals:',
    ...(data.scope.non_goals.length > 0 ? data.scope.non_goals.map((item) => `  - ${item}`) : ['  - (none)']),
    '',
    '## Milestones',
    ...(data.milestones.length > 0
      ? data.milestones.map((m) => `- ${m.order}. ${m.id} [${m.status}] ${m.title}: ${m.outcome}`)
      : ['- (none)']),
    '',
    '## Tasks',
    ...(data.tasks.length > 0
      ? data.tasks.map((t) => `- ${t.id} [${t.status}] (${t.milestone}) ${t.title} — ${t.objective}`)
      : ['- (none)']),
    '',
    '## Decisions',
    ...(data.decisions.length > 0
      ? data.decisions.map((d) => `- ${d.id} [${d.status}] ${d.title}: ${d.rationale}`)
      : ['- (none)']),
    '',
    '## Latest Handoff',
    ...(data.latestHandoff
      ? [
          `- ID: ${data.latestHandoff.id} (${data.latestHandoff.created_at})`,
          `- Summary: ${data.latestHandoff.summary}`,
          `- Next Action: ${data.latestHandoff.next_action}`,
        ]
      : ['- (none)']),
  ];
  return `${lines.join('\n')}\n`;
}

export function formatInventory(inventory: ProjectInventory): string {
  const lines = [
    `Project Root: ${inventory.project_root}`,
    `Guardrail Initialized: ${inventory.guardrail_initialized ? 'yes' : 'no'}`,
    `Detected Stacks: ${inventory.detected_stacks.length > 0 ? inventory.detected_stacks.join(', ') : '(none detected)'}`,
    `Manifests: ${inventory.manifests.length > 0 ? inventory.manifests.join(', ') : '(none)'}`,
    `Top-Level Directories: ${inventory.top_level_dirs.length > 0 ? inventory.top_level_dirs.join(', ') : '(none)'}`,
    `Entry Points: ${inventory.entry_points.length > 0 ? inventory.entry_points.join(', ') : '(none)'}`,
  ];
  if (inventory.package_summary) {
    if (inventory.package_summary.name) lines.push(`Package: ${inventory.package_summary.name}`);
    if (inventory.package_summary.scripts.length > 0) {
      lines.push(`Scripts: ${inventory.package_summary.scripts.join(', ')}`);
    }
  }
  return lines.join('\n');
}

export function formatAuditReport(report: AuditReport): string {
  const header = `Anti-Slop Audit (${report.scanned_path}): ${report.findings_count} finding(s) across ${report.files_scanned} file(s)${report.truncated ? ' [truncated]' : ''}`;
  if (report.findings.length === 0) {
    return `${header}\nNo slop patterns detected.`;
  }
  const rows = report.findings.map(
    (item) => `${item.id}. [${item.severity.toUpperCase()}] ${item.rule} ${item.file}:${item.line} — ${item.message}`,
  );
  return [header, ...rows].join('\n');
}
