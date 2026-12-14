# design-taste-frontend gate record

Run with tasteskill 2.5.1 (`Leonxlnx/taste-skill` at 952435f) on the generated page
`storefront/public/landing-assets/index.html`, kind `software`, category "online store and order
desk for shops", primary action "Start your store free". The checker served a copy of
`public/landing-assets` from a scratch folder (`--root`), never the repo.

| Run | Result |
|---|---|
| First full `consistency.mjs` (5 widths) | 189 FAIL, 37 WARN |
| Quick runs while fixing (1440, 390) | 25, then 20 FAIL |
| `gate.mjs` round 1 | FAIL 5 |
| `gate.mjs` round 2 | FAIL 2 |
| `gate.mjs` round 3 | **GATE: PASS** (5 waivers, 22 WARN) |
| Quick check after the last visual fixes | only the 5 waived findings |

## Waivers (5, the gate's maximum)

- **text-only** on `section#faq`: sections.md allows one section without a picture for an FAQ; it ends with the Book a demo button and the close follows.
- **copy-headings** on `Keeps the receiver and the card message`: card titles follow copy.md's own rule for cards: a verb and an object (Warns about double shifts); each names the thing it handles.
- **section-gaps** on `section#top / section#orders`: the dealt centred hero fades its window into the ground at its foot; the checker counts the faded rows as content.
- **moment-none** on `(the page)`: the dealt moments run on the kit's moment scripts, and this page ships no script; its one moment is the order board's load sequence in the hero (CSS).
- **section-gaps** on `section#security / section#faq`: at 390 the security section is 1.4 screens of content in its two phone screens; the rest of its second screen is the air above the change of ground.

## WARNs kept

- `copy-length`: the FAQ holds about 230 words a screen (ten real answers); feature sections 103 to 108.
- `nav-current`: the nav does not mark the section in view (that needs script; the page ships none).
- `section-air` / `empty-area`: delivery (53%) and stock (42% empty) on one 1440x900 screen each.
- `cut-text`: two long demo lines in the order board ellipsize at 390.
- `fade-cut`: the hero window fades into the ground at its foot (the dealt centred hero does this by design).
- `visual-caption`: a demo invoice line under the screenshot read as a caption (false match).
- `dark-ground`: the builder screenshot (white UI) on the white page.

## What the gate could not check

The real `requital.io` host (Caddy is not changed until the owner deploys it) and Safari or
Firefox rendering; all runs used the preinstalled Chromium.

## Re-check 2026-12-13 (owner headline, WhatsApp demo, claim changes)

- `copy-lint.mjs --kind software`: **0 FAIL, 0 WARN** (879 words).
- `consistency.mjs --quick --widths 1440,390`: 7 FAIL, 28 WARN. Six are the five findings waived above (one of them reported at both widths). The seventh is new: **`phone-number`** on the hero's "Book a demo on WhatsApp" link (the kit's house rule 9 forbids a phone number in a real format). The owner asked for exactly this link (decision 2, 2026-12-13), so it stays; it is not added as a sixth waiver because the gate allows five.
- Section heights unchanged (every section one or two screens at 1440x900; the orders section's content is 780px of its 900).
- The owner's headline is three sentences; the kit's rule 1 asks for a category noun in the h1. The owner's words win; the subhead carries the category (store, orders, payments, delivery).

## v2 (2026-12-13): owner overrides

The owner's v2 brief outranks the gate where they conflict (logged in `DESIGN.md`): the one-section-
per-screen rule, the no-scroll-motion rule and the no-tilt rule are dropped, so the checker's
`section-height`, `scroll-linked`, `scroll-reveal`, `pinned` and `tilt` findings no longer apply.
What still applies and passed: `copy-lint.mjs --kind software` **0 FAIL, 0 WARN** (948 words); the
equal-edges, overflow, tap-size (48px), focus, heading-order and head-tag checks were re-measured
with Playwright and Lighthouse (`review-v2.md`). The `phone-number` finding on the WhatsApp demo
link stays the owner's exception.
