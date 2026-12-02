package agentguardrail.authz

import rego.v1

default decision := {
  "outcome": "INVALID",
  "reason_code": "request.invalid",
}

valid_delegation if {
  not input.delegation
}

valid_delegation if {
  is_object(input.delegation)
  is_object(input.delegation.subject)
  input.delegation.subject.type == "human"
  is_string(input.delegation.subject.id)
  input.delegation.subject.id != ""
}

valid_request if {
  is_object(input)
  valid_delegation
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
  "outcome": "DENY",
  "reason_code": "delegation.subject_not_authorized",
} if {
  input.principal.id == "calendar-assistant"
  input.action.id == "calendar.event.create"
  input.resource.id == "team-calendar"
  input.delegation.subject.id != "alice"
}

else := {
  "outcome": "ALLOW",
  "reason_code": "policy.permit",
} if {
  input.principal.id == "calendar-assistant"
  input.action.id == "calendar.event.create"
  input.resource.id == "team-calendar"
  input.tenant == "org-demo"
  not input.delegation
}

else := {
  "outcome": "ALLOW",
  "reason_code": "policy.delegated_permit",
} if {
  input.principal.id == "calendar-assistant"
  input.action.id == "calendar.event.create"
  input.resource.id == "team-calendar"
  input.tenant == "org-demo"
  input.delegation.subject.id == "alice"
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
