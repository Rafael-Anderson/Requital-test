# Animation review (review-animations skill, Emil Kowalski standards)

Scope: every animation and transition in `storefront/landing/landing.css` (the page has no
JavaScript animation). Reviewed after two fix rounds; the findings that were fixed are in the first
table, what remains is in the verdict.

## Findings (fixed during review)

| Before | After | Why |
| --- | --- | --- |
| `lp-fade-out` / `lp-fade-in` opacity crossfade on the board's status chips | `lp-roll-out` / `lp-roll-in`: `transform: translateY(±120%)` inside an `overflow: hidden` line, 280ms `cubic-bezier(0.23, 1, 0.32, 1)` | A crossfade showed two half-transparent labels at once (axe caught one at 1.35:1); a roll reads as the status changing and keeps every word at full contrast |
| `lp-land`: `opacity: 0 → 1` + `translateY(-10px) scale(0.98)` on the new order card | `clip-path: inset(0 0 100% 0) → inset(0)` + `translateY(-6px)`, 480ms strong ease-out | No half-transparent text; the clip reveals the card downward from its top edge, in the direction it lands |
| Hero words `opacity: 0 → 1` + `translateY(8px)` | `translateY(10px) → none`, no fade, 520ms, 0/50/100ms stagger, only under `html.m-enter` | The words are readable from the first paint (no entrance that hides words, LCP not delayed); a no-script visit shows the page at rest |
| `iris-opens` scroll-driven `clip-path: circle()` on the Gulf section (`animation-timeline: view()`) | Removed | Scroll-linked motion on a section of facts has no purpose a merchant needs; it hid the section's content in full-page captures and at mid-scroll |
| FAQ `<details>` chevron rotating 200ms | Removed with the accordion (answers always shown) | Opening an answer changed the section's height after load |

## Remaining motion

| Element | Motion | Duration / easing | Trigger | Reduced motion |
| --- | --- | --- | --- | --- |
| Buttons | hover: background + `translateY(-1px)`; press: `scale(0.97)` | 150ms `ease` (colour), 160ms / 120ms on press, `cubic-bezier(0.23, 1, 0.32, 1)` | pointer (hover gated to `(hover: hover) and (pointer: fine)`) | colour only, no transform |
| Nav links, footer links | colour | 150ms `ease` | hover (gated) | unchanged (colour) |
| Hero words | rise 10px | 520ms, stagger 50ms | load, once | none |
| Hero window | rise 24px | 700ms, 160ms delay | load, once | none |
| Order board: new order | clip reveal + 6px drop | 480ms at 0.9s | load, once | shown at rest |
| Order board: pay link to "Paid, Tabby"; rider "picked up" to "at drop-off" | roll | 280ms at 1.8s and 2.7s | load, once | final state shown |

## Verdict

1. **Feel-breaking regressions**: none. No `ease-in`, no `scale(0)`, no `transition: all`, nothing on a keyboard or high-frequency action.
2. **Missed simplifications**: none left; the scroll moment and the accordion chevron were deleted.
3. **Performance**: transform, clip-path and colour only; no layout properties animate; nothing is driven by a CSS variable on a parent.
4. **Interruptibility & timing**: the keyframe animations run once on load and are never user-triggered, so nothing needs to be grabbed mid-flight; buttons use transitions (interruptible). Press is faster (120ms) than release (160ms).
5. **Origin & cohesion**: the board's motion explains the product (an order arrives, a payment lands, a rider reaches the door) and stays crisp, like the admin it shows. Durations over 300ms are the explanatory load sequence only (marketing exception in STANDARDS.md).
6. **Accessibility**: `prefers-reduced-motion: reduce` removes every movement and shows the final state; every hover is gated to fine pointers.

**Decision: Approve.**

## Re-check 2026-12-13

No motion was added or changed. The new h1 is three `<span>` lines inside the same `lp-e1` entrance (transform only, 520ms, no fade); the WhatsApp button uses the existing tonal button and its transitions. Verdict unchanged: **Approve**.
