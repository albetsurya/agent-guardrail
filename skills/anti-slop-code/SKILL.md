---
name: anti-slop-code
description: Optional code-comment hygiene filter for AI coding agents. Use when cleaning up or reviewing comments to remove generic AI-slop comments while preserving real engineering context and leaving executable code untouched.
---

# Anti-Slop Code Comment Filter

Adapted from `miqdadbadjuber/anti-slop` (MIT License; see `THIRD_PARTY_NOTICES.md`).

## Scope Guardrail

- Only modify or write comments when running a comment cleanup pass. Never change executable code, identifiers, imports, control flow, formatting, or logic unless explicitly requested by the active task.
- Never strip comments or docstrings that carry real engineering information.

## Remove or Simplify These Patterns

1. **Decorative separators**: Banner lines built from repeated characters or ALL CAPS headers (`// ===== AUTH =====`, `/* ---- ROUTES ---- */`). Replace with a plain single-line comment or remove if obvious.
2. **Restating the obvious**: Comments that repeat the next statement (`// Increment counter` above `count += 1;`, `// User class` above `class User`).
3. **Step-by-step workflow narration**: Numbered narration inside code (`// Step 1: Validate input`, `// Step 2: Save record`).
4. **Empty labels & vague TODOs**: `// Main logic`, `// Helper function`, `// Note: This is important`, or `// TODO: Improve this` with no concrete task or constraint.
5. **Signature echo JSDoc**: Docblocks that only repeat `@param` / `@returns` names without explaining contracts, edge cases, errors, or invariants.
6. **Decorative emoji & end markers**: `// ✅ Validated`, `// 🚀 Fast path`, `} // end if`, `// End of function`.
7. **Over-explained notes**: Multi-line essays around a single-line constraint. State the constraint directly in one line (two at most if each adds a distinct fact).

## Always Preserve

Keep comments and docstrings that document:
- Business rules, domain invariants, and why an approach was chosen
- Architectural or protocol constraints and API contracts
- Security boundaries, concurrency assumptions, or non-obvious workarounds
- Edge cases, performance trade-offs, and licensing notices

## Pre-Completion Check

- Every kept comment explains *why*, *constraint*, or *non-obvious behavior* rather than repeating *what* the code already shows.
- Short, natural sentence case; roughly one comment per logical block when needed, none when the code is self-explanatory.
- Executable code behavior and tests remain unchanged.
