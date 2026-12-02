import { requireCoreTerminalApproval } from '../approval.js';
import { GuardrailError, RevisionConflictError } from '../errors.js';
import {
  type AlignmentCheck,
  AlignmentCheckSchema,
  type ScopeProposal,
  ScopeProposalSchema,
  ScopeSchema,
  utcNow,
} from '../models.js';
import {
  createNativePolicyEngine,
  POLICY_CONTRACT_VERSION,
  POLICY_ENGINE_VERSION,
  type NativePolicyRequest,
  type NativePolicyResponse,
  type PolicyEnginePort,
} from '../native-policy-engine.js';
import type { StorageEngine } from '../storage.js';

export interface RecordAlignmentCheckInput {
  requestSummary: string;
  status: AlignmentCheck['status'];
  rationale: string;
  impact?: string;
  proposedDelta?: string[];
}

export class AlignmentService {
  private policyEngine: PolicyEnginePort | undefined;

  constructor(
    private readonly storage: StorageEngine,
    policyEngine?: PolicyEnginePort,
  ) {
    this.policyEngine = policyEngine;
  }

  private getPolicyEngine(): PolicyEnginePort {
    this.policyEngine ??= createNativePolicyEngine();
    return this.policyEngine;
  }

  private evaluatePolicy(request: NativePolicyRequest): NativePolicyResponse {
    const response = this.getPolicyEngine().evaluate(request);
    if (response.outcome !== 'ALLOW') {
      throw new GuardrailError(
        `Rust policy evaluation did not allow this operation (${response.reason_code}: ${response.explanation_key}).`,
        response.outcome === 'REQUIRE_APPROVAL' ? 'APPROVAL_REQUIRED' : 'INVALID_STATE',
      );
    }
    if (
      response.contract_version !== POLICY_CONTRACT_VERSION ||
      response.policy_version !== POLICY_ENGINE_VERSION ||
      response.scope_version !== request.scope_version ||
      response.proposal_id !== (request.proposal?.proposal_id ?? null)
    ) {
      throw new GuardrailError('Rust policy response does not match the evaluated Core state.', 'NATIVE_ENGINE_ERROR');
    }
    return response;
  }

  private evaluateProposal(scope: Awaited<ReturnType<StorageEngine['readJson']>>, proposal: ScopeProposal): void {
    const currentScope = ScopeSchema.parse(scope);
    this.evaluatePolicy({
      contract_version: POLICY_CONTRACT_VERSION,
      policy_version: POLICY_ENGINE_VERSION,
      operation: 'propose_scope_change',
      scope_status: currentScope.status,
      scope_version: currentScope.version,
      expected_scope_version: currentScope.version,
      proposal: null,
      approval: null,
      proposed_delta: proposal.proposed_delta,
    });
  }

  async proposeScopeChange(
    title: string,
    reason: string,
    impact = '',
    proposedDelta: string[] = [],
  ): Promise<ScopeProposal> {
    return this.storage.withWriteLock(async () => {
      const proposal = ScopeProposalSchema.parse({ title, reason, impact, proposed_delta: proposedDelta });
      const currentScope = await this.storage.readJson(this.storage.stateFile('scope.json'), ScopeSchema);
      this.evaluateProposal(currentScope, proposal);
      await this.storage.writeJson(this.storage.collectionPath('proposals', proposal.id), proposal);
      return proposal;
    });
  }

  async listProposals(status?: ScopeProposal['status']): Promise<ScopeProposal[]> {
    const proposals = await this.storage.listCollection('proposals', ScopeProposalSchema);
    const filtered = status ? proposals.filter((proposal) => proposal.status === status) : proposals;
    return filtered.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async decideScopeChange(
    proposalId: string,
    decision: 'approved' | 'rejected' | 'deferred',
    note = '',
    expectedRevision?: number,
  ): Promise<ScopeProposal> {
    return this.storage.withWriteLock(async () => {
      const targetPath = this.storage.collectionPath('proposals', proposalId);
      const proposal = await this.storage.readJson(targetPath, ScopeProposalSchema);
      if (expectedRevision !== undefined && proposal.revision !== expectedRevision) {
        throw new RevisionConflictError(`scope proposal ${proposalId}`, expectedRevision, proposal.revision);
      }
      if (proposal.status !== 'pending_approval') {
        throw new GuardrailError('Only pending proposals can be decided.', 'INVALID_STATE');
      }
      const currentScope =
        decision === 'approved' ? await this.storage.readJson(this.storage.stateFile('scope.json'), ScopeSchema) : null;
      if (decision === 'approved' && currentScope?.status !== 'approved') {
        throw new GuardrailError(
          'Scope changes can only be applied after the baseline scope has been approved.',
          'INVALID_STATE',
        );
      }
      await requireCoreTerminalApproval(
        `Confirm ${decision} for proposal ${proposal.id} revision ${proposal.revision}?\nTitle: ${proposal.title}\nReason: ${proposal.reason}\nImpact: ${proposal.impact}\nProposed delta: ${proposal.proposed_delta.join('; ')}`,
      );

      if (decision === 'approved' && currentScope) {
        this.evaluatePolicy({
          contract_version: POLICY_CONTRACT_VERSION,
          policy_version: POLICY_ENGINE_VERSION,
          operation: 'apply_scope_change',
          scope_status: currentScope.status,
          scope_version: currentScope.version,
          expected_scope_version: currentScope.version,
          proposal: {
            proposal_id: proposal.id,
            proposal_revision: proposal.revision,
            status: proposal.status,
          },
          // This consistency DTO is constructed internally only after Core's
          // process-owned TTY prompt. It is not cryptographic human identity proof.
          approval: {
            decision: 'approved',
            source: 'interactive_cli',
            proposal_id: proposal.id,
            proposal_revision: proposal.revision,
            scope_version: currentScope.version,
          },
          proposed_delta: proposal.proposed_delta,
        });
      }

      const updated = ScopeProposalSchema.parse({
        ...proposal,
        status: decision,
        decided_at: utcNow(),
        decision_note: note,
        revision: proposal.revision + 1,
      });
      await this.storage.writeJson(targetPath, updated);
      if (decision === 'approved' && currentScope) {
        const scopePath = this.storage.stateFile('scope.json');
        const nextItems = [...currentScope.in_scope];
        for (const item of updated.proposed_delta) {
          if (!nextItems.includes(item)) nextItems.push(item);
        }
        const nextScope = ScopeSchema.parse({
          ...currentScope,
          in_scope: nextItems,
          version: currentScope.version + 1,
          updated_at: utcNow(),
        });
        await this.storage.writeJson(scopePath, nextScope);
      }
      return updated;
    });
  }

  async recordAlignmentCheck(
    input: RecordAlignmentCheckInput,
  ): Promise<{ alignment: AlignmentCheck; proposal: ScopeProposal | null }> {
    return this.storage.withWriteLock(async () => {
      let proposal: ScopeProposal | null = null;
      if (input.status === 'scope_change') {
        proposal = ScopeProposalSchema.parse({
          title: input.requestSummary.trim().slice(0, 160),
          reason: input.rationale,
          impact: input.impact ?? '',
          proposed_delta: input.proposedDelta ?? [],
        });
        const currentScope = await this.storage.readJson(this.storage.stateFile('scope.json'), ScopeSchema);
        this.evaluateProposal(currentScope, proposal);
        await this.storage.writeJson(this.storage.collectionPath('proposals', proposal.id), proposal);
      }

      const alignment = AlignmentCheckSchema.parse({
        request_summary: input.requestSummary,
        status: input.status,
        rationale: input.rationale,
        impact: input.impact ?? '',
        proposal_id: proposal?.id ?? null,
      });
      await this.storage.writeJson(this.storage.collectionPath('alignments', alignment.id), alignment);
      return { alignment, proposal };
    });
  }

  async listAlignmentChecks(): Promise<AlignmentCheck[]> {
    const records = await this.storage.listCollection('alignments', AlignmentCheckSchema);
    return records.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
}
