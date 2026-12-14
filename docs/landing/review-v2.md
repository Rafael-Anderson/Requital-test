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

## Round 5: owner polish (2026-12-14)

The owner reviewed v2 and asked for five fixes. Before/after shots, light and dark, at 1440, 768
and 390: `screenshots/v2/polish/<n>-<section>-<width>-<scheme>-<before|after>.webp`. Follow-section
scroll videos: `video/follow-1440.mp4`, `video/follow-390.mp4`.

| # | Owner's note | Fix | Shots |
|---|---|---|---|
| 1 | The pinned board looks empty: every card except #1047 is a grey skeleton; a sea of white beside the step | Real demo orders in every column (two per column, names, prices, chips), drawn quieter by colour, not opacity (grey type at 5:1 and more); #1047 lifted 4px with a 2px teal ring and a soft glow; a 1 to 4 rail beside the words (a step lights when the card lands, the line between steps fills as it travels); the board widened to 8 of 12 columns | `1-follow-*` |
| 2 | The laptop's 4th product card is cut off at the right | Three products, the grid ending exactly 14px before the phone at every width (640 to 1920 measured) | `2-store-*` |
| 3 | ~150px of dead space after the security grid; the FAQ's left column is only a heading | Security bottom padding 128 to 64px (40px on a phone); FAQ left column has the heading, a line ("Short answers about price, payments, delivery and moving your shop.") and the WhatsApp card; the questions stay right. On a phone the card stays under the questions | `3-security-faq-*` |
| 4 | Mobile follow section: only swipe cards | A four-row board above the swipe row; #1047 slides down it (a `view()` timeline on the board) and each row's number lights as it arrives. Reduced motion or no support: each row shows the card at its own stage. Under 360px the label sits above its slot. 390 total 7,982px | `4-follow-390-*`, `video/follow-390.mp4` |
| 5 | The strip opens on a clipped word | Root cause: `overflow: hidden` made the strip its own scroll container, so `view()` measured the wrong scroller and the drift sat at a fixed mid-offset (about -240px at 1440) that cut the first name. `overflow: clip` (not a scroll container) gives the root timeline back; the track starts with padding the width of the fade, and both edges fade the same (9%) | `5-marquee-*` |

Also found and fixed on the way: at 1024 to 1279 the pinned board's cards overflowed (8 cards);
the drop slot now holds an invisible copy of #1047 so it is always the card's exact size, card rows
may wrap, and the source tag and counts hide under 1280. 0 overflowing cards at 1024.

Checks: no horizontal overflow at 1440, 1024, 768, 640, 390, 360 and 320 at any scroll position;
tap targets 48px (skip link aside); keyboard order unchanged; dark mode and reduced motion shot
(`screenshots/v2/polish/*-dark-*`). Lighthouse on the production build (`next start`), two runs
each: mobile 100/100/100 (Performance, Accessibility, Best Practices), LCP 0.8 s, CLS 0, TBT 0 to
20 ms; desktop 100/100/100, LCP 0.2 s, CLS 0. SEO 100 on the static server (66 on 127.0.0.1 only
because of the localhost platform robots.txt). Executable JS 538 B raw, 267 B gzip (unchanged);
page 22.9 KB gzip. Page heights: 1440 10,920px, 390 7,982px.

Rubric after round 5: Layout balance 9 to 10 (no dead bands, FAQ columns balance), Product staging
9 to 10 (a busy live board, the storefront mock with nothing cut), Mobile design 9 (the moving
lane added within the 8,000px budget); the rest unchanged.
