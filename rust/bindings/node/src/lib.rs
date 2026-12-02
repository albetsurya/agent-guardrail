//! NAPI-RS boundary for the deterministic AgentGuardrail policy evaluator.
//!
//! The binding accepts and returns JSON strings so the versioned wire contract
//! remains explicit and independent of NAPI's object conversion behavior.

use ag_domain::EvaluationRequest;
use napi::{Error, Result, Status};

/// Evaluate a normalized policy request and return the versioned JSON response.
///
/// This function performs no I/O. It does not authenticate the caller or prove
/// that an approval attestation originated from a human interaction.
#[napi]
pub fn evaluate_policy(request_json: String) -> Result<String> {
    evaluate_policy_json(&request_json).map_err(|message| Error::new(Status::InvalidArg, message))
}

/// Return the contract and policy versions supported by this native module.
#[napi]
pub fn native_engine_info() -> String {
    format!(
        r#"{{"contract_version":{},"policy_version":{},"engine":"agent-guardrail-rust"}}"#,
        ag_domain::CONTRACT_VERSION,
        ag_domain::POLICY_VERSION
    )
}

fn evaluate_policy_json(request_json: &str) -> std::result::Result<String, String> {
    let request: EvaluationRequest = serde_json::from_str(request_json)
        .map_err(|error| format!("INVALID_REQUEST_JSON: {error}"))?;

    let response = ag_policy::evaluate(&request);
    serde_json::to_string(&response)
        .map_err(|error| format!("SERIALIZATION_ERROR: {error}"))
}

#[cfg(test)]
mod tests {
    use super::{evaluate_policy_json, native_engine_info};
    use ag_domain::{EvaluationOutcome, EvaluationRequest, PolicyOperation, ScopeStatus};
    use serde_json::json;

    fn valid_request_json() -> String {
        serde_json::to_string(&EvaluationRequest {
            contract_version: ag_domain::CONTRACT_VERSION,
            policy_version: ag_domain::POLICY_VERSION,
            operation: PolicyOperation::ProposeScopeChange,
            scope_status: ScopeStatus::Approved,
            scope_version: 4,
            expected_scope_version: Some(4),
            proposal: None,
            approval: None,
            proposed_delta: vec!["Add reporting".to_owned()],
        })
        .expect("request serializes")
    }

    #[test]
    fn napi_boundary_returns_stable_policy_json() {
        let response = evaluate_policy_json(&valid_request_json()).expect("evaluation succeeds");
        let parsed: serde_json::Value =
            serde_json::from_str(&response).expect("response is valid JSON");

        assert_eq!(parsed["outcome"], json!("ALLOW"));
        assert_eq!(parsed["reason_code"], json!("ALLOWED"));
        assert_eq!(parsed["contract_version"], json!(1));
        assert_eq!(parsed["policy_version"], json!(1));
    }

    #[test]
    fn malformed_json_is_rejected_with_stable_error_prefix() {
        let error = evaluate_policy_json("{").expect_err("malformed JSON must fail");
        assert!(error.starts_with("INVALID_REQUEST_JSON:"));
    }

    #[test]
    fn invalid_policy_input_is_a_structured_invalid_response() {
        let mut request: EvaluationRequest =
            serde_json::from_str(&valid_request_json()).expect("request parses");
        request.contract_version = 999;
        let response = evaluate_policy_json(
            &serde_json::to_string(&request).expect("request serializes"),
        )
        .expect("policy invalidity is a structured response");
        let parsed: serde_json::Value =
            serde_json::from_str(&response).expect("response is valid JSON");

        assert_eq!(parsed["outcome"], json!("INVALID"));
        assert_eq!(parsed["reason_code"], json!("UNSUPPORTED_CONTRACT_VERSION"));
    }

    #[test]
    fn engine_info_reports_supported_versions() {
        let info: serde_json::Value =
            serde_json::from_str(&native_engine_info()).expect("engine info is valid JSON");
        assert_eq!(info["contract_version"], json!(1));
        assert_eq!(info["policy_version"], json!(1));
        assert_eq!(info["engine"], json!("agent-guardrail-rust"));
        assert_eq!(EvaluationOutcome::Allow, EvaluationOutcome::Allow);
    }
}
