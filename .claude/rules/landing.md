---
paths:
  - "storefront/landing/**"
  - "storefront/public/landing-assets/**"
  - "storefront/app/?marketing?/**"
  - "storefront/lib/platform-home*"
  - "docs/landing/**"
---
# requital.io landing page

Design and research: `docs/landing/`. Skills: `frontend-design`, `apple-design`, `review-animations` for motion. Owner choices in `docs/landing/taste-gate.md` win over a skill.

- The page is a generated static file. After any change here run `UPDATE_LANDING=1 npx vitest run landing/landing.generate` in `storefront/` and commit the output.
- No framework JavaScript. The test caps script size.
- All copy lives in `copy.en.ts`. Every claim must be in `docs/landing/facts.md` with the code that proves it is live. No pricing, numbers or quotes without proof; `TESTIMONIALS` stays empty until real ones exist.
- Only the exact hosts `requital.io` and `www.requital.io` get this page; shops are untouched. Its sitemap has one URL.
- Scroll effects sit inside `@supports (animation-timeline: view())` and `prefers-reduced-motion: no-preference`, so the page is complete without either. Reveals are timed, never scrubbed.
- An `overflow: hidden` ancestor becomes the scroller for `view()`. Use `overflow: clip`.
- Styles stay under `.lp` with `--l-*` tokens.
- Check below-the-fold states from viewport frames, not a `fullPage` capture.
