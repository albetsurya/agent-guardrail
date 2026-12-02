use serde::{Deserialize, Serialize};

use crate::{ReasonCode, CONTRACT_VERSION, POLICY_VERSION};

/// Operation submitted for deterministic policy evaluation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PolicyOperation {
    EvaluateAction,
    ProposeScopeChange,
    ApplyScopeChange,
}

/// State of the currently persisted scope, supplied by the TypeScript Core.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ScopeStatus {
    Draft,
    Approved,
}

/// Current status of a scope-change proposal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProposalStatus {
    PendingApproval,
    Approved,
    Rejected,
    Deferred,
}

/// Approval decision already recorded by the existing TypeScript workflow.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalDecision {
    Approved,
    Rejected,
    Deferred,
}

/// Declared workflow source of an approval record.
///
/// This is application-level context, not cryptographic proof of a human identity
/// or proof that an interactive prompt was genuinely displayed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalSource {
    InteractiveCli,
}

/// Versioned context about the proposal being evaluated.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProposalContext {
    pub proposal_id: String,
    pub proposal_revision: u64,
    pub status: ProposalStatus,
}

/// Approval record supplied by the TypeScript Core after its approval workflow.
///
/// The Rust evaluator can check consistency of these declared fields only. The
/// TypeScript Core remains responsible for authorization and persistence.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ApprovalAttestation {
    pub decision: ApprovalDecision,
    pub source: ApprovalSource,
    pub proposal_id: String,
    pub proposal_revision: u64,
    pub scope_version: u64,
}

/// Normalized policy request. Natural-language interpretation is out of scope.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvaluationRequest {
    pub contract_version: u16,
    pub policy_version: u16,
    pub operation: PolicyOperation,
    pub scope_status: ScopeStatus,
    pub scope_version: u64,
    pub expected_scope_version: Option<u64>,
    pub proposal: Option<ProposalContext>,
    pub approval: Option<ApprovalAttestation>,
    pub proposed_delta: Vec<String>,
}

/// Deterministic policy result. It does not indicate that an action was executed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvaluationResponse {
    pub contract_version: u16,
    pub policy_version: u16,
    pub outcome: EvaluationOutcome,
    pub reason_code: ReasonCode,
    pub explanation_key: String,
    pub approval_required: bool,
    pub scope_version: u64,
    pub proposal_id: Option<String>,
}

impl EvaluationResponse {
    /// Construct a response for the current contract and policy versions.
    pub fn new(
        outcome: EvaluationOutcome,
        reason_code: ReasonCode,
        explanation_key: impl Into<String>,
        approval_required: bool,
        scope_version: u64,
        proposal_id: Option<String>,
    ) -> Self {
        Self {
            contract_version: CONTRACT_VERSION,
            policy_version: POLICY_VERSION,
            outcome,
            reason_code,
            explanation_key: explanation_key.into(),
            approval_required,
            scope_version,
            proposal_id,
        }
    }
}

/// Result category returned by a future pure evaluator.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum EvaluationOutcome {
    Allow,
    Deny,
    RequireApproval,
    Invalid,
}

#[cfg(test)]
mod tests {
    use super::{EvaluationOutcome, EvaluationResponse};
    use crate::ReasonCode;

    #[test]
    fn evaluation_response_wire_format_is_stable() {
        let response = EvaluationResponse::new(
            EvaluationOutcome::RequireApproval,
            ReasonCode::ApprovalRequired,
            "scope.change.requires_human_approval",
            true,
            3,
            Some("SCOPE-1234".to_owned()),
        );

        let encoded = serde_json::to_string(&response).expect("response serializes");
        assert_eq!(
            encoded,
            r#"{"contract_version":1,"policy_version":1,"outcome":"REQUIRE_APPROVAL","reason_code":"APPROVAL_REQUIRED","explanation_key":"scope.change.requires_human_approval","approval_required":true,"scope_version":3,"proposal_id":"SCOPE-1234"}"#
        );
    }
}
