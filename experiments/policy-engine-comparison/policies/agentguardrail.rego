package agentguardrail.authz

import rego.v1

default decision := {
  "outcome": "INVALID",
  "reason_code": "request.invalid",
}

valid_request if {
  is_object(input)
  is_object(input.principal)
  is_string(input.principal.type)
  input.principal.type == "agent"
  is_string(input.principal.id)
  input.principal.id != ""
  is_object(input.action)
  is_string(input.action.id)
  input.action.id != ""
  is_object(input.resource)
  is_string(input.resource.id)
  input.resource.id != ""
  is_string(input.tenant)
  input.tenant != ""
}

decision := {
  "outcome": "INVALID",
  "reason_code": "request.invalid",
} if {
  not valid_request
}

else := {
  "outcome": "DENY",
  "reason_code": "policy.explicit_deny",
} if {
  input.principal.id == "revoked-agent"
}

else := {
  "outcome": "ALLOW",
  "reason_code": "policy.permit",
} if {
  input.principal.id == "calendar-assistant"
  input.action.id == "calendar.event.create"
  input.resource.id == "team-calendar"
}

else := {
  "outcome": "DENY",
  "reason_code": "policy.default_deny",
}

# Deliberately undefined when input does not contain expose=true.
# The Rust harness verifies that this is surfaced as an error/non-decision,
# never silently converted into DENY.
undefined_probe := true if {
  input.expose == true
}
