---
name: anti-slop-ui
description: Optional UI and visual quality filter for AI coding agents. Use when building or reviewing web pages, components, layouts, or styling to avoid generic AI templates and unmotivated visual effects.
---

# Anti-Slop UI & Visual Filter

Adapted from `miqdadbadjuber/anti-slop` (MIT License; see `THIRD_PARTY_NOTICES.md`).

## Core Principle

Reject visual technique without purpose, not technique itself. Before adding gradients, glassmorphism, shadows, glow, badges, or animation, state what hierarchy, readability, or product identity goal it serves.

## Avoid These Generic Patterns

1. **Default AI palettes & glow**: Unmotivated blue-purple/cyan gradients, rainbow accents, blurred radial orbs, or glowing cards/buttons everywhere. Limit active palettes to a clear base plus one deliberate accent.
2. **Uniform pill & shadow bloat**: Applying pill radii or heavy drop shadows to every card, input, and badge flattens visual hierarchy. Keep most surfaces grounded; reserve elevation and accent radii for primary focal elements.
3. **Excessive glassmorphism & stock grids**: Do not stack `backdrop-filter` blur across every container or use decorative blueprint/dot grids behind content without clear product identity.
4. **Template section choreography**: Avoid forcing every page into the same hero -> 3-step "How It Works" -> identical feature cards -> fake "Trusted By" logo bar -> FAQ sequence. Order and vary sections around real product content.
5. **Uniform card grids & fabricated social proof**: Vary visual weight by importance; never invent customer logos, testimonials, or usage statistics.
6. **Unmotivated motion**: Animate only purposeful state changes or transitions (`transform`/`opacity`), respect `prefers-reduced-motion`, and avoid blocking initial render with heavy splash choreography.

## Pre-Completion Check

- Every visual choice (color, elevation, radius, motion, layout) serves a concrete hierarchy or usability goal.
- Empty or sterile defaults are avoided without resorting to generic AI decoration.
- No fabricated logos, fake metrics, or placeholder buttons remain.
- Layout handles desktop and mobile widths without horizontal overflow or clipped controls.
