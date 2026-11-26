# Project State Format

All state is rooted at `.agentguardrail/`. Structured records use JSON and are validated with Zod v4. Prose documents use Markdown. JSON is chosen for MVP to avoid unsafe YAML parsing and extra parser complexity.

## Layout

```text
.agentguardrail/
├── project.json
├── brief.json
├── scope.json
├── tasks/
├── proposals/
├── evidence/
├── decisions/
└── sessions/
```

## Task JSON example

```json
{
  "schema_version": 1,
  "id": "TASK-0123ABCD",
  "title": "Create a project shell",
  "objective": "Create a minimal runnable project skeleton.",
  "why": "Establish a safe foundation before feature work.",
  "milestone": "MVP",
  "status": "ready",
  "allowed_paths": ["src/**", "tests/**"],
  "acceptance_criteria": [
    { "id": "AC-0123ABCD", "description": "CLI starts and shows help.", "required": true, "status": "pending" }
  ],
  "verification_plan": ["Run the CLI help command."],
  "risk": "low",
  "dependencies": [],
  "created_at": "2026-11-26T00:00:00.000Z",
  "updated_at": "2026-11-26T00:00:00.000Z",
  "revision": 1
}
```

## Safety

- Parse JSON with Node.js `JSON.parse` and validate with Zod.
- Use atomic writes, backups and revision checks.
- Reject path traversal and symlink escape; never accept arbitrary write roots from an agent.
- Do not store secrets or credentials in project metadata.
