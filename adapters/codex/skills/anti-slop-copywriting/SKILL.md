---
name: anti-slop-copywriting
description: Optional prose and documentation filter for AI coding agents. Use when writing or editing READMEs, docs, UI text, headlines, or CLI messages to remove generic AI buzzwords, unverified claims, and filler prose.
---

# Anti-Slop Copywriting & Docs Filter

Adapted from `miqdadbadjuber/anti-slop` (MIT License; see `THIRD_PARTY_NOTICES.md`).

## Core Rules

1. **No fabricated claims or numbers**: Never invent metrics, benchmarks, user counts, testimonials, dates, or citations. Only state facts observed in source files, tool output, or supplied by the user.
2. **Replace buzzwords with concrete facts**: Cut empty AI vocabulary (*unlock, elevate, empower, delve, showcase, seamless, cutting-edge, game-changer, revolutionary, next-level, robust*) and state what the feature actually does.
3. **Cut empty runway and ceremony**: Skip openings like *"In today's fast-paced world..."*, *"At its core..."*, *"Let's dive in"*, *"I hope this helps!"*, or significance inflation (*"ushering in a new era"*). Start directly with the subject.
4. **Keep voice clear, not sterile**: Removing filler does not mean stripping personality; keep user-specified tone while staying concise and specific.
5. **Clean Markdown & typography**:
   - Use plain headings without decorative emoji prefixes unless the project's existing style intentionally uses them.
   - Avoid stacked ALL CAPS emphasis in prose; express urgency or priority through structure and clear verbs.
   - Keep list items scannable with specific actions or outcomes rather than vague labels.

## Pre-Completion Check

- Every claim, number, and capability mentioned is backed by actual code, docs, or user input.
- Headlines, CLI help text, and docs explain *what it does* and *how to use it* without generic marketing filler.
- No chatbot closers or tutorial meta-signposting leaked into repository files.
