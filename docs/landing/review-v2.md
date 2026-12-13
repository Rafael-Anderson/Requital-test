# Landing page v2: review log (2026-12-13)

Each round: rebuild (`UPDATE_LANDING=1 npx vitest run landing/landing.generate`), then capture at
1440, 1024, 768, 390 and 320. Below-the-fold content is judged from **stitched viewport frames**
(scroll one viewport at a time and screenshot what a reader sees), not from Playwright `fullPage`
captures: a full-page capture freezes every scroll-driven animation at scroll 0, so reveals and
the pinned section look empty in it. Motion is judged from the scroll-through videos.

Screenshots: `screenshots/v2/` (final set) and `screenshots/v2/before-after/` (the eight problems).
Videos: `video/scroll-1440.mp4` (33 s, 2.9 MB) and `video/scroll-390.mp4` (0.9 MB), recorded with
Playwright at a steady ~420 px/s (one 7 px scroll step every 16 ms; the recording itself is 25 fps).

## The eight problems, before and after

| # | Problem (live v1) | v2 | Before | After |
|---|---|---|---|---|
| 1 | Flat white ground, two pale teal bands | Ink hero with a mint/teal glow behind the board and a horizon above it, fading dot grid, film grain; dark Gulf band with a large Dirham mark; dark closing with its own glow; light sections in warm off-white with a faint tint | `before-after/hero-before.webp` | `before-after/hero-after.webp`, `before-after/gulf-after.webp` |
| 2 | Zero scroll motion | Board flattens out of perspective as the hero scrolls, partner names drift, headings and tiles rise on view, pinned "Follow an order", bento tile loops | (none) | `video/scroll-1440.mp4`, `before-after/follow-states-after.webp` |
| 3 | 300-450px dead gaps from the screen-grid rule | Sections size to content: 72 / 96 / 128px padding (phone / tablet / desktop) from one scale | `before-after/full-1440-before.webp` | `screenshots/v2/full-1440.webp` |
| 4 | Lopsided splits (tall text left, short card top-aligned right) | Splits centre-align their columns (storefront), or become grids that fill both sides (security 2x2); the orders split is now the pinned stage | `before-after/split-before.webp` | `before-after/store-after.webp`, `before-after/security-after.webp` |
| 5 | Every section the same template | Nine sections, no two neighbours alike: centred hero, strip, pinned stage, bento, device composition, statement band, heading + grid, sticky aside + accordion, centred close | `before-after/template-before.webp` | `before-after/features-after.webp` |
| 6 | Hero board: empty "New" gap, faded and clipped cards | Four columns of two whole cards, nothing masked or clipped, no clip-reveal on load; a snap row on a phone | `before-after/hero-before.webp`, `hero-390-before.webp` | `before-after/hero-after.webp`, `hero-390-after.webp` |
| 7 | Grey admin screenshot with an off-brand red button, unreadable on a phone | HTML mock of a demo shop on a teal stage: laptop browser plus overlapping phone, teal buttons, product art drawn in SVG; on a phone only the phone, at legible size | `before-after/store-before.webp`, `store-390-before.webp` | `before-after/store-after.webp`, `store-390-after.webp` |
| 8 | FAQ button floating alone, close jammed against the wordmark, 12,545px phone page | FAQ accordion with a help card aligned under it; 112-160px between the close and the wordmark; phone page 7,839px | `before-after/faq-before.webp`, `close-before.webp`, `full-390-before.webp` | `before-after/faq-after.webp`, `close-after.webp`, `screenshots/v2/full-390.webp` |

## Rounds

### Round 1 (first build)

Measured: 1440 = 11,122px, 390 = 11,392px; no horizontal overflow.
- Hero h1 tracking -0.045em read cramped ("Sell online." letters touching). Glow sat below the fold.
- The "Follow an order" board was small inside its pinned viewport and its empty columns read unfinished.
- Bento zones and slider tiles had more empty tinted area than content.
- Storefront: the phone covered the demo shop's hero headline.
- Phone page 11,392px against the 8,000px target: the follow steps (1,749px) and bento (2,712px) stacked every card.
Shots: scratch only (round-1 frames were superseded the same hour).

### Round 2

Changes: h1 tracking -0.04em; glow raised; follow board gained skeleton cards (three per column)
and larger type; zones map widened; phone moved to the end edge; on a phone the follow steps and
the bento became swipe rows of whole cards with the next one peeking and a "Swipe" hint; security
on a phone became a compact icon list; phone spacing tightened.
Measured: 390 = 7,811px (target 8,000), 768 = 9,617px, 1440 = 10,930px.
- Follow step text faded too slowly: at many scroll positions a step was half-faded (fades took 18% of each quarter).
- Tablet (768) bento left single tiles alone on a row.

### Round 3

Changes: step and chip fades shortened to 9% / 6% of each quarter; the stage got 8 of 12 columns;
an explicit tablet bento grid (`z z / s k / r v / c c`); tap targets raised to 48px (nav links,
login, nav button, footer and legal links, skip link).
Checked: dark mode, reduced motion, JS off, keyboard order (skip link first, visible ring on every
stop), no element under 48px outside running text, no horizontal overflow at 1440/390/320 at any
scroll position. Side by side with Linear, Stripe and Mercury at 1440: the first screen held up,
but our light source barely showed above the fold (Mercury's light reads at once).

### Round 4 (motion review)

`find-animation-opportunities`, `choreograph` and `review-animations` were run against the page
(`animation-review.md`, v2 section). Fixed:
- Heading and tile reveals were scroll-scrubbed (`animation-timeline: view()`), so they sat
  half-faded whenever the reader stopped. Now a timed 480-560ms rise, once, triggered by the
  loop observer (`.lp-seen`), staggered 0/70/120/150/170/185ms; hidden only after the script ran.
- The reveal's transition overrode the tiles' hover transition; the tile lift now uses the
  independent `translate` property and both transitions are listed together.
- A horizon glow above the board's top edge so the light reads on the first screen.

## Final rubric (round 4)

| Area | Score | Evidence |
|---|---|---|
| Atmosphere / background | 9 | Ink hero lit from behind the product with a visible horizon, fading dot grid and grain; two more dark bands (Gulf with the Dirham mark, closing with its own glow); light sections warm off-white, never flat white |
| Layout balance and spacing | 9 | One spacing scale (72/96/128); no section taller than its content; the only split (storefront) centres its columns; security is heading plus a filled 2x2 grid |
| Section rhythm / variety | 9 | Nine sections, no neighbours alike; light/dark alternation hero, light x3, dark, light x2, dark |
| Typography | 9 | 96px/600 display at -0.04em against 16-20px/400 text; h2 56px; tracking tightens with size; no CLS from fonts (metric-matched fallback) |
| Product staging | 9 | The real board in perspective with glow; the same board reused for the pinned story; demo storefront in a laptop and phone |
| Scroll motion quality | 9 | One pinned sequence that explains the product, depth on the hero board, drift on the strip, timed reveals; nothing scrubbed leaves text half-faded |
| Micro-interactions | 9 | Buttons lift and press, tiles lift 2px, underlines draw on nav and footer links, accordion icon turns and the answer height eases, focus rings on every stop |
| Mobile design | 9 | 7,839px; hero board, follow steps and bento are swipe rows of whole cards; the phone mock is legible; 48px targets |
| Copy clarity (5-second test) | 9 | Headline and subhead unchanged; every section heading names its subject; copy-lint 0 FAIL, 0 WARN |
| Performance | 10 | Final production build: Lighthouse 100/100/100 (Performance, Accessibility, Best Practices) on two mobile and two desktop runs, mobile LCP 1.1 s, CLS 0, TBT 30-80 ms; SEO 100 on the same file without the localhost platform robots.txt (on 127.0.0.1 the platform disallow-all fails is-crawlable); executable JS is 315 B gzip (two inline scripts), the whole page 21 KB gzip with CSS inlined |
| Accessibility | 10 | Lighthouse 100; keyboard order and focus checked; reduced motion gives a complete static page; no-JS render identical |

Not judged in a real browser: Safari and Firefox (Chromium only here). Both are covered by feature
queries: without `animation-timeline` the page is fully static and complete; without
`::details-content` the FAQ opens instantly.
