use serde::{Deserialize, Serialize};

/// Stable machine-readable policy reason identifiers.
///
/// Names are serialized exactly as uppercase snake case. Add new variants
/// without renaming existing ones; changing an identifier requires a contract
/// compatibility decision and fixture updates.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ReasonCode {
    Allowed,
    InvalidInput,
    UnsupportedContractVersion,
    UnsupportedPolicyVersion,
    DirectScopeReplacementForbidden,
    ApprovalRequired,
    ApprovalContextMismatch,
    ScopeNotApproved,
    StaleScopeRevision,
    StaleProposalRevision,
    ProposalNotFound,
    ProposalNotPending,
}

#[cfg(test)]
mod tests {
    use super::ReasonCode;

    #[test]
    fn reason_code_serialization_is_stable() {
        let encoded = serde_json::to_string(&ReasonCode::ApprovalRequired)
            .expect("reason code serializes");
        assert_eq!(encoded, r#""APPROVAL_REQUIRED""#);
    }
}
