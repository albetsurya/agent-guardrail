//! Versioned, I/O-free domain contracts for AgentGuardrail's policy engine.
//!
//! This crate defines data shapes and validates bounded inputs. It does not
//! evaluate policy, access application state, or establish human identity.

mod contract;
mod reason;
mod validation;

pub use contract::{
    ApprovalAttestation, ApprovalDecision, ApprovalSource, EvaluationOutcome, EvaluationRequest,
    EvaluationResponse, PolicyOperation, ProposalContext, ProposalStatus, ScopeStatus,
};
pub use reason::ReasonCode;
pub use validation::{validate_request, DomainValidationError};

/// Current JSON contract version understood by this crate.
pub const CONTRACT_VERSION: u16 = 1;

/// Initial deterministic policy rule-set version.
pub const POLICY_VERSION: u16 = 1;
