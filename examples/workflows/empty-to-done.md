# End-to-End Walkthrough: Empty Repository to Verified Handoff

This walkthrough demonstrates the complete **AgentGuardrail** lifecycle on an empty project (`CourseBooker`) from initial setup to scope drift detection, host-observed verification, and cross-agent handoff.

## 1. Initialize in an Empty Project

```bash
mkdir course-booker && cd course-booker
agent-guard init --name "CourseBooker"
```

## 2. Define & Approve Product Brief

```bash
agent-guard brief set \
  --outcome "Course booking platform for tutoring owners and students" \
  --target-user "Tutoring center owners and students" \
  --problem "Manual WhatsApp booking causes overlapping slot reservations" \
  --solution "Self-service class catalog and atomic slot reservation" \
  --journey "Browse classes -> Pick slot -> Confirm booking" \
  --success "Zero double-bookings during pilot week"

agent-guard brief approve --confirm
```

## 3. Lock the MVP Scope Boundary

```bash
agent-guard scope set \
  --in-scope "Class catalog" "Student booking" "Owner dashboard" \
  --non-goal "Payment gateway" "Native mobile app" "Multi-branch management" \
  --deferred "Referral system"

agent-guard scope approve --confirm
```

## 4. Plan One Milestone & One Focused Task

```bash
agent-guard milestone add --title "MVP Booking Core" --outcome "Students reserve slots safely" --order 1
agent-guard task add \
  --title "Implement atomic slot booking API" \
  --objective "Reject overlapping reservations inside an atomic check" \
  --criteria "Rejects double-booked slots with 409 conflict" \
  --verify "vitest run tests/booking.test.ts" \
  --milestone MIL-XXXX
```

## 5. Catch Mid-Sprint Scope Creep

When a user asks `"Add Stripe payment checkout and referral points"`:

```bash
agent-guard alignment check \
  --summary "Add Stripe payment gateway" \
  --status scope_change \
  --rationale "Payment gateway is listed under approved non-goals" \
  --impact "Adds webhook/PCI complexity and delays MVP launch by 2 weeks" \
  --delta "Stripe checkout endpoint"

# Proposal remains pending until human decides:
agent-guard scope reject SCOPE-XXXX --confirm --note "Defer until post-MVP release"
```

## 6. Work, Verify with Provenance, Complete & Handoff

```bash
agent-guard task start TASK-XXXX
agent-guard task review TASK-XXXX

# Attempting completion before verification is rejected:
agent-guard task complete TASK-XXXX
# -> Error: Required acceptance criteria are not all satisfied.

# Record host-observed execution proof with exit code 0:
agent-guard task verify TASK-XXXX \
  --method "vitest run tests/booking.test.ts" \
  --result passed \
  --provenance host_observed \
  --command "vitest run tests/booking.test.ts" \
  --exit-code 0 \
  --output "14 passed (14)" \
  --evidence "All booking concurrency tests passed locally"

agent-guard task criterion TASK-XXXX AC-XXXX --status satisfied
agent-guard task complete TASK-XXXX --require-trusted

# Save resumable handoff for Claude Code / Codex / Cursor / Antigravity / OpenCode:
agent-guard handoff create \
  --summary "Booking reservation API implemented and verified" \
  --completed "Atomic booking endpoint and concurrency tests" \
  --file "src/routes/bookings.ts" \
  --check "vitest run tests/booking.test.ts (exit 0)" \
  --next-action "Build owner schedule dashboard view"
```
