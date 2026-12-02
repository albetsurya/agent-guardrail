//! Pure deterministic policy evaluation for AgentGuardrail.
//!
//! This crate consumes normalized, versioned context supplied by the TypeScript
//! Core. It performs no I/O and cannot establish whether an approval attestation
//! genuinely came from a human. The Core remains the authorization and
//! persistence boundary.

use ag_domain::{
    validate_request, EvaluationOutcome, EvaluationRequest, EvaluationResponse, PolicyOperation,
    ProposalStatus, ReasonCode, ScopeStatus,
};

/// Evaluate one normalized policy request without reading or mutating application state.
///
/// `ALLOW` means the declared context passes these policy checks. In particular,
/// an `ApprovalAttestation` is only a consistency claim from the caller; it is
/// not cryptographic proof of human identity or interaction.
pub fn evaluate(request: &EvaluationRequest) -> EvaluationResponse {
    if let Err(error) = validate_request(request) {
        let reason = match error {
            ag_domain::DomainValidationError::UnsupportedContractVersion => {
                ReasonCode::UnsupportedContractVersion
            }
            ag_domain::DomainValidationError::UnsupportedPolicyVersion => {
                ReasonCode::UnsupportedPolicyVersion
            }
            _ => ReasonCode::InvalidInput,
        };
        return response(
            EvaluationOutcome::Invalid,
            reason,
            "request.invalid",
            false,
            request.scope_version,
            request
                .proposal
                .as_ref()
                .map(|proposal| proposal.proposal_id.clone()),
        );
    }

    if let Some(expected) = request.expected_scope_version {
        if expected != request.scope_version {
            return response(
                EvaluationOutcome::Deny,
                ReasonCode::StaleScopeRevision,
                "scope.revision.stale",
                false,
                request.scope_version,
                request
                    .proposal
                    .as_ref()
                    .map(|proposal| proposal.proposal_id.clone()),
            );
        }
    }

    match request.operation {
        PolicyOperation::EvaluateAction => response(
            EvaluationOutcome::Invalid,
            ReasonCode::InvalidInput,
            "action.classification.required",
            false,
            request.scope_version,
            None,
        ),
        PolicyOperation::ProposeScopeChange => evaluate_proposal(request),
        PolicyOperation::ApplyScopeChange => evaluate_application(request),
    }
}

fn evaluate_proposal(request: &EvaluationRequest) -> EvaluationResponse {
    if request.proposed_delta.is_empty() {
        return response(
            EvaluationOutcome::Invalid,
            ReasonCode::InvalidInput,
            "scope.proposal.delta_required",
            false,
            request.scope_version,
            None,
        );
    }

    response(
        EvaluationOutcome::Allow,
        ReasonCode::Allowed,
        "scope.proposal.creation_allowed",
        false,
        request.scope_version,
        None,
    )
}

fn evaluate_application(request: &EvaluationRequest) -> EvaluationResponse {
    let Some(proposal) = request.proposal.as_ref() else {
        return response(
            EvaluationOutcome::Invalid,
            ReasonCode::InvalidInput,
            "request.proposal.required",
            false,
            request.scope_version,
            None,
        );
    };

    let proposal_id = Some(proposal.proposal_id.clone());

    if request.scope_status != ScopeStatus::Approved {
        return response(
            EvaluationOutcome::Deny,
            ReasonCode::ScopeNotApproved,
            "scope.must_be_approved",
            false,
            request.scope_version,
            proposal_id,
        );
    }

    if proposal.status != ProposalStatus::PendingApproval {
        return response(
            EvaluationOutcome::Deny,
            ReasonCode::ProposalNotPending,
            "scope.proposal.not_pending",
            false,
            request.scope_version,
            proposal_id,
        );
    }

    let Some(approval) = request.approval.as_ref() else {
        return response(
            EvaluationOutcome::RequireApproval,
            ReasonCode::ApprovalRequired,
            "scope.change.requires_human_approval",
            true,
            request.scope_version,
            proposal_id,
        );
    };

    if approval.decision != ag_domain::ApprovalDecision::Approved
        || approval.source != ag_domain::ApprovalSource::InteractiveCli
        || approval.proposal_id != proposal.proposal_id
    {
        return response(
            EvaluationOutcome::Deny,
            ReasonCode::ApprovalContextMismatch,
            "scope.approval.context_mismatch",
            false,
            request.scope_version,
            proposal_id,
        );
    }

    if approval.proposal_revision != proposal.proposal_revision {
        return response(
            EvaluationOutcome::Deny,
            ReasonCode::StaleProposalRevision,
            "scope.proposal.revision_stale",
            false,
            request.scope_version,
            proposal_id,
        );
    }

    if approval.scope_version != request.scope_version {
        return response(
            EvaluationOutcome::Deny,
            ReasonCode::StaleScopeRevision,
            "scope.revision.stale",
            false,
            request.scope_version,
            proposal_id,
        );
    }

    response(
        EvaluationOutcome::Allow,
        ReasonCode::Allowed,
        "scope.change.policy_checks_passed",
        false,
        request.scope_version,
        proposal_id,
    )
}

fn response(
    outcome: EvaluationOutcome,
    reason: ReasonCode,
    explanation_key: &'static str,
    approval_required: bool,
    scope_version: u64,
    proposal_id: Option<String>,
) -> EvaluationResponse {
    EvaluationResponse::new(
        outcome,
        reason,
        explanation_key,
        approval_required,
        scope_version,
        proposal_id,
    )
}

#[cfg(test)]
mod tests {
    use super::evaluate;
    use ag_domain::{
        ApprovalAttestation, ApprovalDecision, ApprovalSource, EvaluationOutcome,
        EvaluationRequest, PolicyOperation, ProposalContext, ProposalStatus, ReasonCode,
        ScopeStatus, CONTRACT_VERSION, POLICY_VERSION,
    };

    fn request(operation: PolicyOperation) -> EvaluationRequest {
        EvaluationRequest {
            contract_version: CONTRACT_VERSION,
            policy_version: POLICY_VERSION,
            operation,
            scope_status: ScopeStatus::Approved,
            scope_version: 4,
            expected_scope_version: Some(4),
            proposal: None,
            approval: None,
            proposed_delta: vec!["Add a social feed".to_owned()],
        }
    }

    fn pending_proposal() -> ProposalContext {
        ProposalContext {
            proposal_id: "SCOPE-1234".to_owned(),
            proposal_revision: 2,
            status: ProposalStatus::PendingApproval,
        }
    }

    fn matching_approval() -> ApprovalAttestation {
        ApprovalAttestation {
            decision: ApprovalDecision::Approved,
            source: ApprovalSource::InteractiveCli,
            proposal_id: "SCOPE-1234".to_owned(),
            proposal_revision: 2,
            scope_version: 4,
        }
    }

    #[test]
    fn approved_scope_change_can_be_proposed_without_applying()
        let result = evaluate(&request(PolicyOperation::ProposeScopeChange));
        assert_eq!(result.outcome, EvaluationOutcome::Allow);
        assert_eq!(result.reason_code, ReasonCode::Allowed);
        assert!(!result.approval_required);
    }

    #[test]
    fn draft_scope_can_accept_a_proposal_draft() {
        let mut input = request(PolicyOperation::ProposeScopeChange);
        input.scope_status = ScopeStatus::Draft;
        let result = evaluate(&input);
        assert_eq!(result.outcome, EvaluationOutcome::Allow);
        assert_eq!(result.reason_code, ReasonCode::Allowed);
    }

    #[test]
    fn scope_change_cannot_be_applied_without_approval_context() {
        let mut input = request(PolicyOperation::ApplyScopeChange);
        input.proposal = Some(pending_proposal());
        let result = evaluate(&input);
        assert_eq!(result.outcome, EvaluationOutcome::RequireApproval);
        assert_eq!(result.reason_code, ReasonCode::ApprovalRequired);
    }

    #[test]
    fn matching_approval_context_passes_policy_checks() {
        let mut input = request(PolicyOperation::ApplyScopeChange);
        input.proposal = Some(pending_proposal());
        input.approval = Some(matching_approval());
        let result = evaluate(&input);
        assert_eq!(result.outcome, EvaluationOutcome::Allow);
        assert_eq!(result.reason_code, ReasonCode::Allowed);
        assert_eq!(result.proposal_id.as_deref(), Some("SCOPE-1234"));
    }

    #[test]
    fn approval_for_another_proposal_is_rejected() {
        let mut input = request(PolicyOperation::ApplyScopeChange);
        input.proposal = Some(pending_proposal());
        let mut approval = matching_approval();
        approval.proposal_id = "SCOPE-9999".to_owned();
        input.approval = Some(approval);
        let result = evaluate(&input);
        assert_eq!(result.outcome, EvaluationOutcome::Deny);
        assert_eq!(result.reason_code, ReasonCode::ApprovalContextMismatch);
    }

    #[test]
    fn stale_approval_revision_is_rejected() {
        let mut input = request(PolicyOperation::ApplyScopeChange);
        input.proposal = Some(pending_proposal());
        let mut approval = matching_approval();
        approval.proposal_revision = 1;
        input.approval = Some(approval);
        let result = evaluate(&input);
        assert_eq!(result.outcome, EvaluationOutcome::Deny);
        assert_eq!(result.reason_code, ReasonCode::StaleProposalRevision);
    }

    #[test]
    fn stale_scope_revision_is_rejected() {
        let mut input = request(PolicyOperation::ApplyScopeChange);
        input.expected_scope_version = Some(3);
        input.proposal = Some(pending_proposal());
        input.approval = Some(matching_approval());
        let result = evaluate(&input);
        assert_eq!(result.outcome, EvaluationOutcome::Deny);
        assert_eq!(result.reason_code, ReasonCode::StaleScopeRevision);
    }

    #[test]
    fn rejected_proposal_cannot_be_applied() {
        let mut input = request(PolicyOperation::ApplyScopeChange);
        let mut proposal = pending_proposal();
        proposal.status = ProposalStatus::Rejected;
        input.proposal = Some(proposal);
        input.approval = Some(matching_approval());
        let result = evaluate(&input);
        assert_eq!(result.outcome, EvaluationOutcome::Deny);
        assert_eq!(result.reason_code, ReasonCode::ProposalNotPending);
    }

    #[test]
    fn action_evaluation_fails_closed_without_structured_classification() {
        let result = evaluate(&request(PolicyOperation::EvaluateAction));
        assert_eq!(result.outcome, EvaluationOutcome::Invalid);
        assert_eq!(result.reason_code, ReasonCode::InvalidInput);
        assert_eq!(result.explanation_key, "action.classification.required");
    }

    #[test]
    fn empty_scope_delta_is_invalid() {
        let mut input = request(PolicyOperation::ProposeScopeChange);
        input.proposed_delta.clear();
        let result = evaluate(&input);
        assert_eq!(result.outcome, EvaluationOutcome::Invalid);
        assert_eq!(result.reason_code, ReasonCode::InvalidInput);
    }

    #[test]
    fn unsupported_contract_version_returns_invalid() {
        let mut input = request(PolicyOperation::ProposeScopeChange);
        input.contract_version = 99;
        let result = evaluate(&input);
        assert_eq!(result.outcome, EvaluationOutcome::Invalid);
        assert_eq!(result.reason_code, ReasonCode::UnsupportedContractVersion);
    }

    #[test]
    fn rejected_approval_decision_is_rejected() {
        let mut input = request(PolicyOperation::ApplyScopeChange);
        input.proposal = Some(pending_proposal());
        let mut approval = matching_approval();
        approval.decision = ApprovalDecision::Rejected;
        input.approval = Some(approval);
        let result = evaluate(&input);
        assert_eq!(result.outcome, EvaluationOutcome::Deny);
        assert_eq!(result.reason_code, ReasonCode::ApprovalContextMismatch);
    }

    #[test]
    fn unknown_approval_source_is_rejected_during_deserialization() {
        let approval = matching_approval();
        let encoded = serde_json::to_value(&approval).expect("approval serializes");
        let mut object = encoded.as_object().expect("approval is an object").clone();
        object.insert(
            "source".to_owned(),
            serde_json::Value::String("mcp_caller".to_owned()),
        );
        let malformed: Result<ApprovalAttestation, _> = serde_json::from_value(object);
        assert!(malformed.is_err());
    }

    #[test]
    fn approval_for_another_scope_revision_is_rejected() {
        let mut input = request(PolicyOperation::ApplyScopeChange);
        input.proposal = Some(pending_proposal());
        let mut approval = matching_approval();
        approval.scope_version = 3;
        input.approval = Some(approval);
        let result = evaluate(&input);
        assert_eq!(result.outcome, EvaluationOutcome::Deny);
        assert_eq!(result.reason_code, ReasonCode::StaleScopeRevision);
    }

    #[test]
    fn application_is_denied_when_scope_is_not_approved() {
        let mut input = request(PolicyOperation::ApplyScopeChange);
        input.scope_status = ScopeStatus::Draft;
        input.proposal = Some(pending_proposal());
        input.approval = Some(matching_approval());
        let result = evaluate(&input);
        assert_eq!(result.outcome, EvaluationOutcome::Deny);
        assert_eq!(result.reason_code, ReasonCode::ScopeNotApproved);
    }

    #[test]
    fn unsupported_policy_version_returns_invalid() {
        let mut input = request(PolicyOperation::ProposeScopeChange);
        input.policy_version = 99;
        let result = evaluate(&input);
        assert_eq!(result.outcome, EvaluationOutcome::Invalid);
        assert_eq!(result.reason_code, ReasonCode::UnsupportedPolicyVersion);
    }

    #[test]
    fn result_is_deterministic_for_identical_requests() {
        let input = request(PolicyOperation::ProposeScopeChange);
        assert_eq!(evaluate(&input), evaluate(&input));
        let encoded = serde_json::to_string(&evaluate(&input)).expect("response serializes");
        assert_eq!(encoded, serde_json::to_string(&evaluate(&input)).unwrap());
    }
}
