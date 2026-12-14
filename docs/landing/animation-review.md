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

## v2 (2026-12-13): find-animation-opportunities, choreograph, review-animations

The v1 tables above describe the retired page. v2 adds scroll motion at the owner's request
(`DESIGN.md`, "Owner overrides"). All three skills were run against `storefront/landing/landing.css`
and the one inline module script.

### find-animation-opportunities (gate: frequency, purpose, speed, function)

| # | Location | Before | Purpose | Frequency | Motion shipped |
| --- | --- | --- | --- | --- | --- |
| 1 | Follow an order (`.lp-follow-*`) | Orders split with a static custom-order panel | Explanation | Once per visit | Pinned 320vh stage: #1047 moves New, Preparing, Out for delivery, Delivered (`transform: translateX`), its chip and meta change by opacity, the active column header lights; linear, scroll-linked (`view-timeline: --follow`, `contain` ranges) |
| 2 | Hero board (`.lp-plane`) | Static, masked at its foot | Spatial consistency (the product comes forward) | Once per visit | `rotateX(16deg) scale(.93)` to flat over the first 75vh of scroll (`scroll(root)`) |
| 3 | Bento tiles (`[data-loop]`) | Static mini UIs | Explanation | Once per visit | One small loop each, 2 to 3 cycles, under 5 s, only while on screen (`.lp-in`): zone rings pulse and the pin drops, the chosen slot's tick redraws, the Slider bar fills, the cash amount rolls to "Cash collected", the scan line sweeps and rows clip in, a highlight sweeps the invoice |
| 4 | Headings, tiles, facts (`.lp-reveal`) | Nothing | Preventing a jarring change (content arriving) | Once per visit | 24px rise and fade, 480/560ms `cubic-bezier(0.23,1,0.32,1)`, non-uniform stagger 0/70/120/150/170/185ms |
| 5 | FAQ (`details`) | Answers always shown | State indication | Occasional | Height via `::details-content` + `interpolate-size`, 260ms; answer rises 6px; plus icon turns 45deg in 240ms |

Rejected: a cursor-following glow in the hero (decoration over a functional product image); a count-up on figures (there are no real figures to count); a parallax on body text (reading); motion on the nav links beyond the underline (used many times a visit).

### choreograph: hero entrance timeline

| Element | Role | Starts | Duration | Motion | Relationship |
| --- | --- | --- | --- | --- | --- |
| h1 | Lead | 0ms | 600ms | 16px rise, no fade | first |
| Lead paragraph | Support | 80ms | 500ms | 10px rise | overlaps h1 |
| Actions, trust line | Support | 140ms | 500ms | 10px rise | overlaps lead |
| Board stage | Lead object | 200ms | 800ms | 40px rise | overlaps; the scroll tilt is on a child (`.lp-plane`), so the two never fight over one transform |
| "Pay link sent" chip | Decoration | 1,600ms | 280ms | rolls to "Paid, card" | after the group settles |
| Glow, grid, grain | Static | | | | |

Kept still on purpose: the nav (one entrance per container; it is chrome), the partner names' own
entrance (only the scroll drift), the steps inside the pinned stage (they change with scroll, they
do not also enter), the footer.

### review-animations

| Before | After | Why |
| --- | --- | --- |
| `.lp-reveal` scrubbed by `animation-timeline: view()` (`entry 0% entry 90%`) | Timed transition (480/560ms) on `.lp-seen`, added once by an IntersectionObserver; hidden only under `html.lp-js` | A scrubbed fade leaves headings half-transparent whenever the reader stops scrolling; reading must never wait on scroll position |
| Tile hover `transition: transform` overridden by the reveal's `transition` | Hover uses `translate: 0 -2px`; the tile rule lists opacity, transform, translate and box-shadow together | The more specific reveal rule silently removed the hover easing (a cohesion and feedback regression) |
| Step text and chip fades taking 18% of each quarter | 9% (text) and 6% (chips) | At many scroll positions a step was half-faded; the swap now reads as a cut with a short bridge |
| Loops could run indefinitely | At most 3 cycles, under 5 s, restarted only on re-entry; paused off screen | WCAG 2.2.2 (moving content over 5 s needs a pause control) and battery |

Accepted with reason: `lp-col-on` animates `background-color`/`color` of four small column headers
(paint, not layout; scroll-linked, cheap); `lp-check` animates `stroke-dashoffset` on a 14px icon.

Reduced motion: every animation and transform transition is removed (`animation: none !important`),
the pinned stage becomes the stepped list, reveals are never hidden, the FAQ opens instantly.
Hover motion is gated to `(hover: hover) and (pointer: fine)`; press feedback is not (touch needs it).

**Decision: Approve.** No motion on keyboard or high-frequency actions, no `ease-in`, no `scale(0)`,
no layout-property animation outside the documented accordion height, reduced motion complete.
What cannot be judged from code: whether the pinned stage's pace (one step per 80vh) feels right on
a trackpad; scrub `video/scroll-1440.mp4` from 0:05 to 0:15.

## Polish round (2026-12-14): what changed and the review of it

New or changed motion, all scroll-linked CSS inside `@supports (animation-timeline: view())` and
`prefers-reduced-motion: no-preference`:

| Before | After | Why |
|---|---|---|
| Marquee drift on `view()` inside `overflow: hidden` | `overflow: clip` | `hidden` makes a scroll container, so `view()` bound to the strip itself and the drift never ran (it sat at a fixed offset, cutting the first name). Latent since v2 |
| #1047 lifted only mid-move (`lp-lift`) | Rests at `translateY(-4px)` with a teal ring and glow; `-10px` + `scale(1.03)` mid-move | The highlight must read at rest, not only while travelling; transform only |
| Chip swaps over 6% to 12% of a quarter | 6% to 10% | Shorter bridge, fewer half-faded frames when the reader stops |
| No progress beside the step text | Rail: circle fill and colour (paint), connector `scaleY` from the top (transform) | Explains where the order is; the circle lights only after the card has landed (causality) |
| Phone: no motion in this section | Lane card `translateY` by whole rows over `cover 30%` to `cover 75%`, holds at each row, chip swaps in a 2% window, row number lights on arrival | Spatial: the card is seen moving down the same four stages the desktop board crosses |

Accepted with reason: the rail circles and lane numbers animate `background-color`, `color` and an
inset `box-shadow` (paint on a 24 to 30px circle, scroll-linked, no layout). Nothing new is on a
hover, keyboard or high-frequency action; there are no new loops.

Reduced motion and no support: the rail is not shown (the step label carries the status), the
desktop stage is the stepped grid, the phone lane shows the card in each row at its own stage, the
strip does not drift and starts with a whole name.

**Decision: Approve.**
