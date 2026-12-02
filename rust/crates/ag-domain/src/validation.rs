use crate::{EvaluationRequest, PolicyOperation, CONTRACT_VERSION, POLICY_VERSION};

/// Upper bounds keep native-boundary inputs predictable and cheap to validate.
pub const MAX_PROPOSED_DELTA_ITEMS: usize = 128;
pub const MAX_DELTA_ITEM_BYTES: usize = 4_096;
pub const MAX_IDENTIFIER_BYTES: usize = 128;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DomainValidationError {
    UnsupportedContractVersion,
    UnsupportedPolicyVersion,
    MissingProposal,
    MissingExpectedScopeVersion,
    EmptyDeltaItem,
    DeltaItemTooLarge,
    TooManyDeltaItems,
    IdentifierEmpty,
    IdentifierTooLarge,
    ZeroRevision,
}

impl std::fmt::Display for DomainValidationError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{self:?}")
    }
}

impl std::error::Error for DomainValidationError {}

/// Validate shape-level invariants without reading state or making policy decisions.
pub fn validate_request(request: &EvaluationRequest) -> Result<(), DomainValidationError> {
    if request.contract_version != CONTRACT_VERSION {
        return Err(DomainValidationError::UnsupportedContractVersion);
    }
    if request.policy_version != POLICY_VERSION {
        return Err(DomainValidationError::UnsupportedPolicyVersion);
    }
    if request.scope_version == 0 {
        return Err(DomainValidationError::ZeroRevision);
    }
    if request.proposed_delta.len() > MAX_PROPOSED_DELTA_ITEMS {
        return Err(DomainValidationError::TooManyDeltaItems);
    }
    for item in &request.proposed_delta {
        if item.trim().is_empty() {
            return Err(DomainValidationError::EmptyDeltaItem);
        }
        if item.len() > MAX_DELTA_ITEM_BYTES {
            return Err(DomainValidationError::DeltaItemTooLarge);
        }
    }

    if let Some(expected) = request.expected_scope_version {
        if expected == 0 {
            return Err(DomainValidationError::ZeroRevision);
        }
    }

    if request.operation == PolicyOperation::ApplyScopeChange
        && request.expected_scope_version.is_none()
    {
        return Err(DomainValidationError::MissingExpectedScopeVersion);
    }

    if let Some(proposal) = &request.proposal {
        validate_identifier(&proposal.proposal_id)?;
        if proposal.proposal_revision == 0 {
            return Err(DomainValidationError::ZeroRevision);
        }
    } else if matches!(request.operation, PolicyOperation::ApplyScopeChange) {
        return Err(DomainValidationError::MissingProposal);
    }

    if let Some(approval) = &request.approval {
        validate_identifier(&approval.proposal_id)?;
        if approval.proposal_revision == 0 || approval.scope_version == 0 {
            return Err(DomainValidationError::ZeroRevision);
        }
    }

    Ok(())
}

fn validate_identifier(value: &str) -> Result<(), DomainValidationError> {
    if value.trim().is_empty() {
        return Err(DomainValidationError::IdentifierEmpty);
    }
    if value.len() > MAX_IDENTIFIER_BYTES {
        return Err(DomainValidationError::IdentifierTooLarge);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        ApprovalAttestation, ApprovalDecision, ApprovalSource, EvaluationRequest, PolicyOperation,
        ProposalContext, ProposalStatus, ScopeStatus,
    };

    fn request() -> EvaluationRequest {
        EvaluationRequest {
            contract_version: CONTRACT_VERSION,
            policy_version: POLICY_VERSION,
            operation: PolicyOperation::ProposeScopeChange,
            scope_status: ScopeStatus::Approved,
            scope_version: 3,
            expected_scope_version: Some(3),
            proposal: None,
            approval: None,
            proposed_delta: vec!["Add a reporting screen".to_owned()],
        }
    }

    #[test]
    fn accepts_valid_normalized_request() {
        assert_eq!(validate_request(&request()), Ok(()));
    }

    #[test]
    fn rejects_unsupported_contract_version() {
        let mut input = request();
        input.contract_version = 99;
        assert_eq!(
            validate_request(&input),
            Err(DomainValidationError::UnsupportedContractVersion)
        );
    }

    #[test]
    fn rejects_unsupported_policy_version() {
        let mut input = request();
        input.policy_version = 99;
        assert_eq!(
            validate_request(&input),
            Err(DomainValidationError::UnsupportedPolicyVersion)
        );
    }

    #[test]
    fn rejects_apply_without_expected_revision_and_proposal() {
        let mut input = request();
        input.operation = PolicyOperation::ApplyScopeChange;
        input.expected_scope_version = None;
        assert_eq!(
            validate_request(&input),
            Err(DomainValidationError::MissingExpectedScopeVersion)
        );
    }

    #[test]
    fn rejects_apply_without_proposal() {
        let mut input = request();
        input.operation = PolicyOperation::ApplyScopeChange;
        assert_eq!(
            validate_request(&input),
            Err(DomainValidationError::MissingProposal)
        );
    }

    #[test]
    fn rejects_blank_delta_item() {
        let mut input = request();
        input.proposed_delta = vec!["  ".to_owned()];
        assert_eq!(
            validate_request(&input),
            Err(DomainValidationError::EmptyDeltaItem)
        );
    }

    #[test]
    fn rejects_oversized_delta_collection() {
        let mut input = request();
        input.proposed_delta = vec!["x".to_owned(); MAX_PROPOSED_DELTA_ITEMS + 1];
        assert_eq!(
            validate_request(&input),
            Err(DomainValidationError::TooManyDeltaItems)
        );
    }

    #[test]
    fn rejects_oversized_delta_item() {
        let mut input = request();
        input.proposed_delta = vec!["x".repeat(MAX_DELTA_ITEM_BYTES + 1)];
        assert_eq!(
            validate_request(&input),
            Err(DomainValidationError::DeltaItemTooLarge)
        );
    }

    #[test]
    fn serde_round_trip_preserves_versioned_contract() {
        let input = request();
        let encoded = serde_json::to_string(&input).expect("request serializes");
        let decoded: EvaluationRequest =
            serde_json::from_str(&encoded).expect("request deserializes");
        assert_eq!(decoded, input);
    }

    #[test]
    fn serde_rejects_unknown_fields() {
        let json = r#"{
            "contract_version": 1,
            "policy_version": 1,
            "operation": "evaluate_action",
            "scope_status": "approved",
            "scope_version": 3,
            "expected_scope_version": null,
            "proposal": null,
            "approval": null,
            "proposed_delta": [],
            "unexpected": true
        }"#;
        assert!(serde_json::from_str::<EvaluationRequest>(json).is_err());
    }

    #[test]
    fn rejects_blank_proposal_identifier() {
        let mut input = request();
        input.proposal = Some(ProposalContext {
            proposal_id: "  ".to_owned(),
            proposal_revision: 1,
            status: ProposalStatus::PendingApproval,
        });
        assert_eq!(
            validate_request(&input),
            Err(DomainValidationError::IdentifierEmpty)
        );
    }

    #[test]
    fn rejects_oversized_proposal_identifier() {
        let mut input = request();
        input.proposal = Some(ProposalContext {
            proposal_id: "x".repeat(MAX_IDENTIFIER_BYTES + 1),
            proposal_revision: 1,
            status: ProposalStatus::PendingApproval,
        });
        assert_eq!(
            validate_request(&input),
            Err(DomainValidationError::IdentifierTooLarge)
        );
    }

    #[test]
    fn rejects_zero_approval_revision() {
        let mut input = request();
        input.approval = Some(ApprovalAttestation {
            decision: ApprovalDecision::Approved,
            source: ApprovalSource::InteractiveCli,
            proposal_id: "SCOPE-1234".to_owned(),
            proposal_revision: 0,
            scope_version: 3,
        });
        assert_eq!(
            validate_request(&input),
            Err(DomainValidationError::ZeroRevision)
        );
    }

    #[test]
    fn rejects_zero_scope_version() {
        let mut input = request();
        input.scope_version = 0;
        assert_eq!(
            validate_request(&input),
            Err(DomainValidationError::ZeroRevision)
        );
    }

    #[test]
    fn approval_context_is_explicit_and_versioned() {
        let mut input = request();
        input.proposal = Some(ProposalContext {
            proposal_id: "SCOPE-1234".to_owned(),
            proposal_revision: 2,
            status: ProposalStatus::Approved,
        });
        input.approval = Some(ApprovalAttestation {
            decision: ApprovalDecision::Approved,
            source: ApprovalSource::InteractiveCli,
            proposal_id: "SCOPE-1234".to_owned(),
            proposal_revision: 2,
            scope_version: 3,
        });
        assert_eq!(validate_request(&input), Ok(()));
    }
}
