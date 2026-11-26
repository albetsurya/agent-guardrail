# Agent Workflows

## Project kickoff
1. Check whether `.agentguardrail/` exists.
2. If absent, ask the user whether to initialize AgentGuardrail in this repository.
3. Ask one question at a time, starting with the desired outcome and target user.
4. Draft the brief and scope; list assumptions and unknowns.
5. Ask the user to approve the brief and MVP boundary before implementation planning.
6. Create one milestone and a small number of tasks.
7. End with one next action.

## Before substantial implementation
1. Call `get_project_compass` and `get_next_action`.
2. Compare the new request with the approved brief, scope and task.
3. If aligned, create/update the task and confirm acceptance criteria.
4. If unclear, ask one concise question.
5. If out of scope, call `propose_scope_change`; never self-approve.

## Before completion
1. Inspect the relevant diff.
2. Execute only safe checks permitted by the host.
3. Record the exact method, result and evidence.
4. Update acceptance criteria only when evidence supports it.
5. Call `complete_task`; respect a rejected completion if a gate has not passed.

## Switching agents
Create a handoff with a concise summary, completed work, blockers, changed files, checks run and exactly one next action. The next agent reads the handoff and current compass before changing files.
