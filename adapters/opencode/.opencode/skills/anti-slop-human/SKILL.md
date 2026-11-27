---
name: anti-slop-human
description: Optional accessibility and human-usability filter for AI coding agents. Use when building or reviewing interactive UI to verify contrast, keyboard navigation, focus states, and mobile usability.
---

# Anti-Slop Human & Accessibility Filter

Adapted from `miqdadbadjuber/anti-slop` (MIT License; see `THIRD_PARTY_NOTICES.md`).

## Accessibility & Usability Standards

1. **Readable text contrast (WCAG AA)**: Ensure normal text meets at least `4.5:1` contrast and large text (`18px+` or `14px+` bold) meets `3.0:1`. Never place white or light text directly over bright/variable photos or gradients without a protective scrim or solid backing.
2. **Non-text & state contrast**: Interactive borders, icons, focus indicators, and active/selected states must achieve at least `3.0:1` contrast against adjacent colors.
3. **Keyboard-first navigation**: Never strip `outline: none` without providing a visible `:focus-visible` ring. Every interactive control (menus, dialogs, tabs, dropdowns) must work via `Tab`, `Enter`/`Space`, and `Escape` in visual order.
4. **Never rely on color alone**: Pair error, warning, and success colors with explicit text labels or icons so color-blind users and forced-colors modes still understand state.
5. **Real interaction states**: Provide explicit loading, disabled, empty, error, hover, and focus states for forms and actions; avoid dead buttons or non-functional links.
6. **Mobile ergonomics**: Keep touch targets comfortably tappable (`>= 44x44px` when practical), never disable pinch-to-zoom (`user-scalable=no`), and ensure inputs do not trap users under on-screen keyboards.

## Pre-Completion Check

- Every color pairing was checked against WCAG AA thresholds (`4.5:1` normal / `3.0:1` large & UI edges).
- Full keyboard flow works without mouse input, with visible focus indicators in both light and dark themes.
- Errors and statuses include clear plain-language text alongside visual cues.
