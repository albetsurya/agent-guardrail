---
name: verify-and-handoff
description: Use before declaring a task complete, ending a coding session, or switching to another AI agent; record real verification evidence and a resumable handoff.
---

# Verify and Handoff

## Verify
1. Retrieve the task's acceptance criteria and verification plan.
2. Inspect the actual diff and identify files changed.
3. Run only relevant, safe checks through the coding host's normal permission model. Ask before destructive or remote actions.
4. Record each exact check and actual result. If a check was not run, mark it not run.
5. Link evidence to the task. Do not fabricate passing output.
6. Mark criteria satisfied only when supported by evidence or clearly labeled human verification.
7. Use the completion tool; it should reject missing required evidence.

## Handoff
Record:
- What was completed.
- What files or modules changed.
- Decisions made.
- Checks run and results.
- Current task and blockers.
- Open questions.
- One next action.

Keep the handoff concise so a different agent can resume without the previous chat transcript.
