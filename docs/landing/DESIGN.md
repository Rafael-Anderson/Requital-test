# requital.io landing page: design direction v2 (2026-12-13)

v1 (PR #369, `DESIGN-v1.md`) shipped a correct but flat page. The owner's review found eight
problems (flat white ground, no scroll motion, 300 to 450px dead gaps, lopsided splits, one
repeated section template, a broken-looking hero board, an off-brand storefront screenshot, a
12,500px phone page). v2 keeps the copy facts, the headline and subhead, the WhatsApp demo link,
the HTML product mocks and the static generation, and redesigns everything around them.

Skills: `frontend-design` (plan, then review the plan against the brief), `design-taste-frontend`
2.5.1 (copy-lint and the checks that still apply), `apple-design` (easing, depth, type tracking,
reduced motion), `find-animation-opportunities` and `choreograph` (what moves and in what order),
`review-animations` (final motion review). References: `research-v2.md` (Linear, Stripe, Mercury).

## Owner overrides to the taste skill (logged, and followed)

| Taste rule | v2 does | Why |
|---|---|---|
| One section per screen (section height = N screens) | Sections size to their content, with one vertical spacing scale | It created the 300 to 450px dead gaps (problem 3) |
| No fade-in on scroll, nothing moves because the page scrolled | Headings and tiles rise and fade on view (scroll-driven CSS), the hero board settles in depth, the partner strip drifts, one pinned "Follow an order" sequence | The brief asks for purposeful scroll motion (problem 2) |
| No tilt | The hero board is staged in perspective and flattens as you scroll | The brief asks for depth on the product |
| No carousels | The hero board is a horizontal snap row on a phone | The brief asks for it; it keeps whole cards legible at 390 |

## Atmosphere

- **Dark hero** on ink `#0A1618`: a mint `#00D2B4` and teal `#008080` radial glow rising from
  behind the board (one light source, from below, as Mercury and Raycast do), a dot grid that fades
  out toward the edges, and fine film grain (SVG `feTurbulence`, 4% opacity, one data URI).
- **Light sections** on a warm off-white `#F6F7F4` with a faint teal tint at their top edge; cards
  are white. Not cream (`#F4F1EA` is a generated-page tell) and not pure white.
- **Two more dark bands** so the page alternates with intent: the Gulf section (ink with a large
  Dirham symbol drawn in teal at low opacity) and the closing.
- Brand colours only: teal `#008080`, hover `#006B6B`, ink `#0A1618`, mint `#00D2B4`, tint
  `#E6F7F5`. No purple, no gradient blobs: every glow is a radial gradient anchored to an object.

```
 ┌───────────────── dark ─────────────────┐  Hero: h1 / lead / actions, board in perspective, glow + grid + grain
 ├──────────── dark (continues) ──────────┤  Works with: Stripe Nomod Tabby Tamara PayPal Slider Udora (drifts with scroll)
 ├───────────────── light ────────────────┤  Follow an order: 1-4 rail + step text left, a busy board pinned right, #1047 lifted and travelling; phone: a 4-row lane it slides down
 ├───────────────── light ────────────────┤  Bento: 6 tiles of mixed size, each with its own small UI moment
 ├───────────────── light ────────────────┤  Storefront: desktop browser + phone of a demo shop, points beside
 ├───────────────── dark ─────────────────┤  Gulf: currencies set large, four fact columns
 ├───────────────── light ────────────────┤  Security: heading left, 2x2 icon grid right
 ├───────────────── light ────────────────┤  FAQ: heading, a line and the WhatsApp card left, accordion right
 └───────────────── dark ─────────────────┘  Close: h2 + actions, breathing room, wordmark, footer
```

No two neighbours share a layout: centred hero, full-width strip, pinned two-column stage, bento,
overlapping device composition, statement-plus-columns band, heading-plus-grid, sticky aside
accordion, centred close.

## Type

Host Grotesk (self-hosted variable, 400 to 700, metric-matched fallback so the swap shifts nothing).

| Role | 1440 | 390 | Weight | Tracking |
|---|---|---|---|---|
| h1 | 96 / 92 | 40 / 42 | 600 | -0.045em / -0.035em |
| h2 | 56 / 58 | 32 / 35 | 600 | -0.035em |
| h3 | 20 / 28 | 18 / 26 | 600 | -0.01em |
| lead | 20 / 30 | 17 / 27 | 400 | 0 |
| body | 16 / 26 | 16 / 25 | 400 | 0 |
| UI in mocks | 13 / 18 | 12 / 17 | 400 / 600 | 0 |

Weight contrast is 600 display against 400 text. No accent word in the h1 (one underlined word
reads as a template tell; the glow carries the colour).

## Spacing

One scale: 8, 12, 16, 24, 32, 48, 64, 96, 128. Sections: 128px top and bottom at 1024 and up,
96px at 640 to 1023, 72px on a phone. Heading to content 48px (32 on a phone).

## Motion (choreograph timeline)

| Element | Role | Trigger | Duration | Motion | Relationship |
|---|---|---|---|---|---|
| h1 | Lead | load | 600ms | 16px rise, no fade (the LCP text paints at once) | first |
| lead, actions | Support | load | 500ms | 10px rise | overlap h1 at +80, +140ms |
| hero board | Lead object | load | 800ms | 40px rise, from rotateX 14deg | +200ms |
| "Pay link sent" chip | Decoration | load +1.6s | 280ms | rolls to "Paid, card" | once |
| hero board | Support | scroll | scroll-linked | rotateX 14 to 0, scale .94 to 1 as the hero leaves | with the glow |
| partner strip | Decoration | scroll | scroll-linked | drifts 0 to -25% sideways | |
| section h2 + intro | Lead | view entry | 0 to 40% of entry | 24px rise + fade | |
| bento tiles | Support | view entry | ranges staggered 0, 8, 14, 18% | 28px rise + fade | non-uniform |
| Follow an order | Lead | pinned scroll | 300vh | #1047 travels four columns, its chip and the step text change | |
| bento tile loops | Decoration | in view | 2 to 3 cycles, under 5s | one small UI change each | paused out of view |
| FAQ answer | State | click | 260ms | height (interpolate-size) + 6px rise | |

Easing: `cubic-bezier(0.23, 1, 0.32, 1)` everywhere (one family). Buttons press `scale(.97)` on
pointer-down in 120ms, hover lifts 1px; cards lift 2px; text links draw their underline in 220ms.
Hover motion only behind `(hover:hover) and (pointer:fine)`.

**Reduced motion:** no scroll-linked or entrance motion, no loops; "Follow an order" is a static
stepped list of four states; FAQ opens instantly. **No support for scroll-driven animations:** the
same static page (every element at rest and visible), via `@supports (animation-timeline: view())`.
**No JS:** everything renders; only the bento loops (started by a 0.6 KB IntersectionObserver
module) do not play.

## JS budget

Total page JS under 20 KB gzip: the one-line `m-enter` switch and one inline module (the loop
observer, under 1 KB). No framework runtime, no scroll library, no scroll-jacking.

## Product staging

- Hero: the whole order board, four columns of two full cards, nothing clipped or faded, on a lit
  plane in perspective. On a phone the columns are a horizontal snap row (whole cards, 82% width,
  the next column peeking).
- Follow an order: the same board, simplified, with order #1047 (12 red roses, a custom order paid
  by card through its pay link) as the one moving card.
- Storefront: an HTML mock of "Demo Flowers" in a desktop browser with a phone overlapping its
  corner, on the brand teal; product pictures are drawn in SVG (no stock photographs, no live shop).

All shop names, products, people and amounts are invented demo data.
