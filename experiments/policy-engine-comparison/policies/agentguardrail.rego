package agentguardrail.authz

import rego.v1

default decision := {
  "outcome": "DENY",
  "reason_code": "policy.default_deny",
}

decision := {
  "outcome": "DENY",
  "reason_code": "policy.explicit_deny",
} if {
  input.principal.id == "revoked-agent"
}

else := {
  "outcome": "ALLOW",
  "reason_code": "policy.permit",
} if {
  input.principal.id in {"calendar-assistant", "revoked-agent"}
  input.action.id == "calendar.event.create"
  input.resource.id == "team-calendar"
}
