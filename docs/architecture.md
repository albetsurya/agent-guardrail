# Architecture — AgentGuardrail

## 1. High-level architecture

```text
Claude Code / Codex / Cursor / Antigravity / OpenCode / Other MCP Hosts
                         |
              Agent Skills + MCP Client
                         |
                 MCP Server Adapter
                         |
                 Application Services
                         |
                     Domain Core
                         |
             Repo-local filesystem store
                  .agentguardrail/
```

The CLI and MCP server call the same application services. Platform adapters must not contain business logic.

## 2. Technology stack

| Layer | Choice | Reason |
|---|---|---|
| Runtime | Node.js 22.14+ | Current LTS-compatible baseline and broad cross-platform support |
| Language | TypeScript 6+ | Shared typed contracts across core, CLI and agent integrations |
| Workspace | pnpm workspaces | Small TypeScript monorepo with workspace protocol |
| MCP | Official MCP TypeScript SDK v2 (`@modelcontextprotocol/server`) | Official server SDK; Zod v4 schemas; stdio and Streamable HTTP paths |
| Validation | Zod v4 | Runtime schema validation and inferred TypeScript types |
| CLI | Commander | Small, composable command interface; interactive discovery may use `@clack/prompts` later |
| Storage | JSON + Markdown files | Human-readable, Git-friendly and no database service |
| Tests | Vitest | Unit and integration testing for TypeScript packages |
| Lint/format | Biome | Unified JS/TS lint and formatting |
| Type checking | TypeScript compiler | Strict compile-time contracts |
| CI | GitHub Actions | Linux, macOS and Windows validation |

Do not add SQLite, Drizzle, Prisma, Redis, PostgreSQL, Fastify, React, cloud services or model orchestration to MVP without an approved ADR. A future local search index may be added only as a rebuildable cache; `.agentguardrail/` files remain canonical.

## 3. Monorepo boundaries

```text
packages/
├── core/       # Zod schemas, domain services, filesystem persistence
├── cli/        # compass commands; calls core only
└── mcp-server/ # MCP tools/resources; calls core only
```

Future `packages/platform-adapters/*` may provide host-specific hooks/manifests. They may call the MCP server or consume canonical Skills, but must not duplicate core business logic.

## 4. Canonical project state

`.agentguardrail/` is the canonical source of truth. Use Markdown for prose and JSON for structured records.

```text
.agentguardrail/
├── config.json
├── project.json
├── brief.json
├── scope.json
├── milestones/
│   └── M001-foundation.json
├── tasks/
│   └── TASK-00000001.json
├── decisions/
│   └── DEC-00000001.md
├── evidence/
│   └── TASK-00000001/
│       └── VER-00000001.json
├── sessions/
│   └── HANDOFF-00000001.json
├── proposals/
│   └── SCOPE-00000001.json
└── snapshots/
```

The names above are illustrative. Use generated stable IDs and UTC ISO-8601 timestamps.

## 5. Domain model

- Project: identity, goal, target user, constraints and status.
- Brief: problem, solution hypothesis, user journey, success criteria, assumptions and open questions.
- Scope: MVP inclusions, non-goals, deferred ideas and approved scope version.
- Milestone: outcome, order, status and dependencies.
- Task: objective, rationale, scope, acceptance criteria, verification plan, risk and status.
- Decision: append-only record with alternatives and consequences.
- ScopeProposal: proposed delta, reason, impact and approval state.
- Verification: command/check or human method, result, timestamp and evidence reference.
- SessionHandoff: summary, files, checks, blockers and next action.

## 6. State machines

### Task
`backlog -> ready -> in_progress -> review -> done`

Alternate states: `blocked`, `cancelled`. A task may return to `in_progress` from `review`. Completion requires all required criteria satisfied and at least one passing or explicitly human-confirmed verification record. Reopening a done task must preserve previous evidence and record why.

### Scope proposal
`pending_approval -> approved | rejected | deferred`

Only an explicit human approval operation may set `approved` or `rejected`. The agent may prepare a proposal but may not self-approve it.

## 7. Service boundaries

- `ProjectService`: initialize, load, status, brief and scope.
- `PlanningService`: milestone/task creation, dependency validation and next action.
- `AlignmentService`: assemble approved context and record an alignment assessment supplied by the agent.
- `DecisionService`: append-only decision log.
- `VerificationService`: register evidence and enforce task completion gates.
- `SessionService`: create and retrieve handoffs.
- `InventoryService` (P1): read-only codebase inventory and Git summary.

The starter currently places these methods on `ProjectStore` for a smaller initial surface. Split services as complexity grows without changing contracts.

## 8. MCP adapter

Expose the same application services as MCP tools. Use the official MCP TypeScript SDK v2 and its current documented API. Default transport is stdio for local integrations. Streamable HTTP may be added later for hosted/team use; it is not enabled by default.

Tool handlers validate input, call deterministic core operations and return structured, actionable content. Do not write logs to stdout while serving stdio; use stderr.

## 9. Agent Skills and platform adapters

Keep canonical Agent Skills in `skills/`. A build/packaging script may copy them into provider-specific plugin roots. Do not hand-maintain divergent business instructions in five locations.

Targets: Claude Code, Codex, Cursor, Antigravity and OpenCode. Begin with generic MCP + portable Skills; add native manifests/hooks only after checking current official docs and running a real host installation test.

## 10. File safety and concurrency

- Write through a temporary file followed by atomic rename.
- Validate stored JSON with Zod before reads and writes.
- Reject path traversal and symlink escapes; keep the state root inside the project root.
- Never overwrite invalid state silently; provide a recoverable diagnostic.
- Use stable IDs, not title-derived identifiers alone.
- Detect stale writes with revision/hash values; return conflict instead of last-write-wins.
- Add a process lock around mutations before claiming multi-process safety.

## 11. Extension points

- Storage interface for a future optional sync/database adapter.
- Host adapter interface for native hooks and skill installation.
- Optional read-only Git/project inventory.
- Optional local UI only after CLI/MCP usage validates the workflow.

## 12. Rust policy-evaluation subsystem (implemented scope-governance integration)

The architecture above remains the application architecture. The Rust subsystem is now integrated through NAPI-RS for deterministic scope-governance evaluation; it does not replace the TypeScript domain core or filesystem store.

```text
Existing CLI / Existing MCP Server
              |
       TypeScript Core
              |
       PolicyEnginePort
              |
        NAPI-RS binding
              |
       Rust policy evaluator
              |
       structured decision
              |
       TypeScript Core
          /       \
  filesystem   approval workflow
```

Current repository layout:

```text
packages/
├── core/
├── cli/
├── mcp-server/
├── native/             # Public platform selector and TS declarations
└── native-*/           # One npm package per supported native target

rust/
├── Cargo.toml
├── crates/
│   ├── ag-domain/
│   └── ag-policy/
└── bindings/
    └── node/
```

The Rust crates are pure and have no filesystem, network, clock, or environment-variable access. TypeScript loads canonical state, constructs a versioned request, calls the native evaluator, maps the result, and owns all persistence and approval transitions. The engine validates structured claims; it does not understand arbitrary natural language or independently prove that a `user_confirmed` attestation came from a human.

Detailed boundaries, contract shape, testing, and packaging are documented in [Rust Engine Technical Architecture](rust-engine-architecture.md).

**Release boundary.** Core uses the public `@agent-guardrail/native` selector. Its optional dependencies deliver the platform binaries at the same version as the selector. The release workflow tests the packed artifacts on all four targets before publication and uses a clean npm install on each target before creating a GitHub Release. See [Testing and Release](testing-and-release.md).
