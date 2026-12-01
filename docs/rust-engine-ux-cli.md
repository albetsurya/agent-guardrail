# AgentGuardrail Rust Engine — CLI UX Specification

**Status:** Approved design baseline  
**Interface:** Existing `agent-guard` CLI  
**Visual direction:** CLI-first, concise, accessible, machine-readable

## 1. UX decision

Do not create a second Rust CLI binary or a web dashboard for the MVP. Rust is an internal policy engine exposed through the existing TypeScript Core. The existing `agent-guard` CLI remains the primary human interface; the existing MCP server remains the agent integration interface.

The new interface must fit the established command style and must not collide with the existing `agent-guard audit` command, which runs the Anti-Slop static scanner.

## 2. User goals

- Understand whether a structured action passes policy.
- See why an action is denied or needs approval.
- Identify the scope/proposal revision involved.
- Obtain stable JSON output for scripts and agents.
- Never confuse a policy decision with execution success or human approval.

## 3. Proposed command surface

The following is a proposal for the MVP; command names must be checked against the current CLI parser before implementation.

```bash
# Evaluate a structured request from a JSON file
agent-guard policy evaluate --input ./action.json

# Emit machine-readable output
agent-guard policy evaluate --input ./action.json --json

# Display supported policy and contract versions
agent-guard policy version
```

Do not add `agent-guard audit` for Rust policy evaluation; that command already has a different meaning.

## 4. Human-readable output

Example only:

```text
AgentGuardrail Policy Evaluation

Decision: REQUIRE_APPROVAL
Reason: OUTSIDE_APPROVED_SCOPE
Action: add_feature
Target: src/features/social-feed/
Scope version: 3

Why:
The proposed change is not included in the approved MVP scope.

Next step:
Create or review a scope-change proposal. An authorized human must explicitly approve it.

Note:
This result evaluates policy only. It does not execute or block an external command by itself.
```

Use semantic labels consistently:
- `ALLOW`: passes the evaluated policy checks.
- `DENY`: violates a policy invariant.
- `REQUIRE_APPROVAL`: explicit human approval is required.
- `INVALID`: input or context is malformed, unsupported, or insufficient.

Color may reinforce meaning but must never be the only way to distinguish outcomes. Respect terminal color settings and provide plain-text output.

## 5. JSON output

JSON output must be stable and intended for machine consumption. It must contain the contract version, outcome, reason code, explanation key, and relevant context references. Do not include terminal color codes or human-only formatting.

Example:

```json
{
  "contract_version": 1,
  "policy_version": "0.1.0",
  "outcome": "REQUIRE_APPROVAL",
  "reason_code": "OUTSIDE_APPROVED_SCOPE",
  "explanation_key": "scope.change.requires_human_approval",
  "approval_required": true,
  "scope_version": 3
}
```

## 6. Exit codes

Reuse the existing CLI exit-code conventions where practical:
- `0`: evaluation completed; inspect the JSON/human-readable outcome.
- `1`: unexpected runtime or native binding failure.
- `2`: invalid command usage or malformed input.
- `3`: approval required, if the command is explicitly run in a gate mode; otherwise use 0 for a completed evaluation.
- `4`: corrupt or invalid persisted project state.

The exact mapping must be finalized alongside CLI tests. A policy `DENY` is a completed evaluation, not automatically a CLI runtime error.

## 7. Interaction rules

- Read-only evaluation must not mutate project state.
- Never prompt the AI agent to self-approve.
- Human approval remains in the existing `scope approve` workflow.
- If required context is missing, explain exactly which field is missing.
- Do not print stack traces by default; provide actionable diagnostics and a verbose mode if needed.
- `--json` must write only valid JSON to stdout; diagnostics belong on stderr.
- No network calls or telemetry.

## 8. MCP consistency

The MCP server and CLI must call the same TypeScript Core adapter. Do not implement policy rules independently in the CLI or MCP handlers. MCP responses must preserve the same outcome and reason code as the CLI JSON output.

## 9. Visual language

Terminal presentation should be restrained:
- Neutral headings and aligned key/value rows.
- Green, amber, red, and neutral labels for outcomes when color is available.
- No ASCII art banners or decorative animation.
- Keep explanations short; show detailed context only with a verbose flag.
