export type GuardrailErrorCode =
  | 'PROJECT_NOT_INITIALIZED'
  | 'INVALID_STATE'
  | 'VALIDATION_ERROR'
  | 'REVISION_CONFLICT'
  | 'DEPENDENCY_CYCLE'
  | 'APPROVAL_REQUIRED'
  | 'VERIFICATION_REQUIRED'
  | 'EVIDENCE_NOT_FOUND'
  | 'PATH_OUTSIDE_PROJECT'
  | 'CORRUPT_PROJECT_STATE'
  | 'LOCK_TIMEOUT';

export type CompassErrorCode = GuardrailErrorCode;

export class GuardrailError extends Error {
  constructor(
    message: string,
    public readonly code: GuardrailErrorCode = 'INVALID_STATE',
  ) {
    super(message);
    this.name = 'GuardrailError';
  }
}

export const CompassError = GuardrailError;

export class NotInitializedError extends GuardrailError {
  constructor(message = 'AgentGuardrail is not initialized in this directory.') {
    super(message, 'PROJECT_NOT_INITIALIZED');
    this.name = 'NotInitializedError';
  }
}

export class ValidationError extends GuardrailError {
  constructor(message: string) {
    super(message, 'VALIDATION_ERROR');
    this.name = 'ValidationError';
  }
}

export class ApprovalRequiredError extends GuardrailError {
  constructor(message = 'Explicit human confirmation is required.') {
    super(message, 'APPROVAL_REQUIRED');
    this.name = 'ApprovalRequiredError';
  }
}

export class VerificationRequiredError extends GuardrailError {
  constructor(message: string) {
    super(message, 'VERIFICATION_REQUIRED');
    this.name = 'VerificationRequiredError';
  }
}

export class RevisionConflictError extends GuardrailError {
  constructor(entity: string, expected: number, actual: number) {
    super(
      `Revision conflict on ${entity}: expected revision ${expected}, but current revision is ${actual}. Reload state before retrying.`,
      'REVISION_CONFLICT',
    );
    this.name = 'RevisionConflictError';
  }
}

export class DependencyCycleError extends GuardrailError {
  constructor(message: string) {
    super(message, 'DEPENDENCY_CYCLE');
    this.name = 'DependencyCycleError';
  }
}

export class CorruptStateError extends GuardrailError {
  constructor(
    message: string,
    public readonly file: string,
    public readonly backupPath?: string,
  ) {
    super(message, 'CORRUPT_PROJECT_STATE');
    this.name = 'CorruptStateError';
  }
}
