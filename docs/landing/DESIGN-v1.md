# requital.io landing page: design direction (v1, superseded by DESIGN.md v2 on 2026-12-13)

Skills used: `frontend-design` (plan, review the plan against the brief), `design-taste-frontend`
2.5.1 (kind, deal, copy rules, page plan, checker), `apple-design` (motion, depth, type), and
`review-animations` (final motion review). Research: `research.md`. Claims: `facts.md`.

## Positioning

**Headline (owner, 2026-12-13):** "Sell online. Deliver across the Gulf. Run it from one place." Subhead: "An online store, one board for every order, card and Tabby payments, and delivery by your drivers or Slider."

**Line:** Requital is the online store and order desk for Gulf shops: the storefront, the order
board, delivery, payments and recipe stock in one place, priced in AED with VAT invoices.

**Single goal:** a merchant starts a store (admin signup, `https://admin.requital.io/signup`).
Secondary: book a demo by email. Nothing else is a filled button.

**Audience:** owners and managers of small Gulf shops that sell and deliver: flowers, gifts, cakes
and food, perfume, retail. Not florist-only. Many run on Instagram, WhatsApp and a payment link
today; some are moving off Shopify.

**What they do today instead:** orders in WhatsApp chats, a payment link from another app, the
driver on the phone, stock in a notebook or a spreadsheet.

**Tone (voice card):**

```
Voice: plain-operator (direct, exact, shop-floor nouns)
Pairs: specific, not salesy; sure, not loud
Person: "you" for the merchant, "Requital" as the subject of feature lines
Sentences: 8 to 16 words; one longer one a section where it explains
Humour: none
House words: orders, order board, pay link, drivers, riders, stock, recipe, branch, AED, VAT
Never: virtue words about ourselves, invented numbers, "seamless", "unlock", "empower", em dashes
```

**Differentiator (the one memorable thing):** the hero is the order board itself, built in live
HTML, with real Gulf details a merchant recognises in one glance: the new UAE Dirham symbol drawn
from the exact path Requital ships, a Tabby payment, a delivery slot, a Slider rider. The board
plays one short sequence on load (a new order lands, another moves to Out for delivery) and rests.
Salla and Zid lead with merchant counts; Requital leads with the day's work.

**One admission:** storefronts are in English today (FAQ).

## The deal (design-taste-frontend, kind = software)

| Part | Dealt | Built as |
|---|---|---|
| Hero | `centred` | Centred h1 and lead, two buttons, the order-board window rising out of a lit frame that fades at the hero's foot |
| Type | `host` | Host Grotesk (display 500, text 400/500); JetBrains Mono dropped (no data labels need it; one font file fewer) |
| Palette | `start.mjs brand` with Requital's own colours | below |
| Nav | `nav-cards` re-dealt to `nav-centre` (no photographs to put in cards) | Wordmark left, three section links centred, Log in and the main button right |
| Footer | `footer-columns` | Product / Company / Legal columns, one legal row |
| Close | `close-word` | h2 and the main button, then the Requital wordmark set across the wrap |
| Rhythm | `surface-pairs` | One `#E6F2F2` band of two sections (Gulf, Security) |
| Buttons | `tonal` | Filled teal main button; tonal (teal tint) secondary |
| Mark | `stack` | Replaced by Requital's own wordmark (`brand/svg/wordmark-r-*.svg`) |
| Moments | `counter-rolls`, `iris-opens` | Neither shipped. `counter-rolls` needs proof figures the page does not have; `iris-opens` was built (CSS scroll-driven) and removed in review (`animation-review.md`). The page's one moment is the order board's load sequence; the gate's `moment-none` is waived for that reason |

Kept from apple-design: one critically damped feel (no overshoot) for UI motion, press feedback on
pointer-down (`:active scale(.97)`, 120ms), hover only behind `(hover:hover) and (pointer:fine)`,
translucent sticky nav (`backdrop-filter`, solid under `prefers-reduced-transparency`), size-specific
tracking (-0.035em at display size, 0 at body), reduced motion = cross-fades or rest.

## Type scale (1440 / 390)

| Role | Size / leading | Weight | Tracking |
|---|---|---|---|
| h1 | 72/74 / 40/42 | 500 | -0.04em / -0.03em |
| h2 | 48/52 / 30/34 | 500 | -0.035em |
| h3, card titles | 20/28 / 18/26 | 500 | -0.01em |
| lead | 20/30 / 18/28 | 400 | 0 |
| body | 16/26 | 400 | 0 |
| small, UI | 14/20, 13/18 | 400/500 | 0.005em |

Faces are self-hosted (`storefront/public/landing-assets/fonts`, OFL texts beside them), no
build-time or runtime Google request. Host Grotesk is one 20 KB variable file (latin), preloaded,
with a metric-matched Arial fallback (`size-adjust` and ascent/descent overrides) so the swap does
not shift layout. IBM Plex Sans Arabic (400, 500, Arabic subset) is declared with an Arabic
`unicode-range` and not preloaded, so it downloads only when Arabic text is on the page (none yet).

## Colour

| Token | Hex | Use |
|---|---|---|
| `--l-bg` | `#FFFFFF` | page ground |
| `--l-surface` | `#E6F2F2` | the one surface band, window chrome |
| `--l-ink` | `#0A1618` | text, footer ground |
| `--l-muted` | `#4F5B5D` | secondary text (7.0:1 on white, 6.1:1 on surface) |
| `--l-action` | `#008080` | main button, links (4.77:1 white on it) |
| `--l-action-hover` | `#006B6B` | hover, accent text (6.33:1 on white) |
| `--l-mint` | `#00D2B4` | accents on the ink footer only |
| `--l-mint-tint` | `#E6F7F5` | text on ink |

No gradients as decoration; one soft lit frame behind the hero window (teal at 10% fading to white).
No violet anywhere. Dark mode: the page follows the system with the ink ground and mint accents
(`prefers-color-scheme: dark`), the window stays light (it is the admin, which is light).

## Grid, spacing, sections

- One `.wrap`: `min(100% - 2 * gutter, 1280px)`, gutter 80 at 1440, 48 at tablet, 24 on a phone.
  12 columns, 24px gap (12 on a phone). Text starts on the left line or the split line (column 7).
- One section per screen at 1440x900 (`height: calc(var(--h) * 100svh)` from 1024 up; content height
  below that), h2 first and top aligned, 120px top padding (96 on a phone). No rules or shadows
  between sections; separation by space and the one surface band.
- Radius: 8px buttons and inputs, 14px cards and windows, 20px the hero frame.

## Motion principles

1. The hero window plays once on load (3 steps, 0.9s apart, done by about 3s) and rests.
   Transform and clip-path only (no half-transparent text), ease-out `cubic-bezier(0.23, 1, 0.32, 1)`.
2. The `data-enter` hero entrance: words and buttons rise 10px over 520ms, 50ms apart, without
   fading; the window rises 24px over 700ms. It runs only when the one-line `html.m-enter` script ran,
   so a no-script visit and reduced motion show the page at rest.
3. No scroll-driven motion (an `iris-opens` scroll moment was built and removed in review).
4. Buttons: hover steps -1px and darkens (150ms ease), press `scale(.97)` on pointer-down (120ms).
   Linked cards lift 2px on hover. All hover motion is gated to fine pointers.
5. No fade-in on scroll for cards or sections, no parallax, no carousels, no tilt.

## Imagery plan

- The UI is built in HTML (crisp at any DPR, a few KB): the order board, a custom order with its pay
  link, a delivery run, the Scan to Stock review, a VAT invoice with its tax summary, the security
  page. Every name, product and amount is demo data invented for the page (for example "Demo
  Flowers", "12 red roses"), no customer data.
- Real screenshots captured with Playwright from a local seeded demo shop: the admin theme builder
  and the storefront it edits, exported as AVIF and WebP at 1x and 2x, shown in a plain browser frame.
- No stock photographs, no people, no logos of customers. Partner names (Stripe, Nomod, Tabby,
  Tamara, PayPal, Slider) as text only.

## Three hero directions (prototypes)

Static prototypes in `docs/landing/prototypes/` (hero only), screenshotted at 1440 and 390:

| | Direction | Read in 5 seconds? | Risk |
|---|---|---|---|
| A | **Product-led, centred** (the dealt hero): the h1, lead and buttons centred, the live order board below in a lit frame | Yes: headline names the category, the board shows the work | Centred hero is common on SaaS pages; the board's Gulf details carry the difference |
| B | **Editorial statement**: a 120px two-line statement across the wrap with small UI chips set inline in the line (a Tabby payment, a rider, an AED total), lead and buttons below | Mostly: the statement reads first, the product reads second | The product is shown only as fragments (the taste skill flags this as weaker for software) |
| C | **Dark "shop operating system"**: ink ground, mint accents, text on the left, a stack of live order cards on the right | Yes, but darker and more "tech" | Near-black with one bright accent is one of the generated-page tells, and Gulf shop owners are not buying a developer tool |

**Chosen: A.** It shows the real product big on the first screen (the strongest proof Requital has,
with no customer figures to show), keeps the admin's light look so the page and the product feel
like one thing, and its Gulf details (Dirham symbol, Tabby, Slider, delivery slot) are what make it
not a template. B is kept as the alternative if the owner wants a more editorial brand; C is
rejected for the reasons above but kept in the PR so the owner can overrule.
