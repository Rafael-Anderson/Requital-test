---
paths:
  - "storefront/{app,components,lib}/**/*.{ts,tsx,css}"
---
# Storefront

Background: `docs/reference/storefront.md`. Token and animation checklist: `storefront/CLAUDE.md`.

**Rendering**
- The shop, theme and first-screen data render on the server and seed the client providers. A new data-driven home section needs an entry in `lib/home-section-queries.ts`, or the page jumps when it loads.
- The server render decides the HTTP status. A missing product, collection, brand or policy must reach `notFound()` during it. A new route with a `slug`, `rest`, `brandId` or `type` param throws synchronously or wraps its children in `RenderWhenShopLoaded`.
- Unwritten policy pages and suspended shops are 404s. Token pages stay 200 with `noindex`.
- Width comes from `StorefrontPageShell` or `.theme-container`.

**Images and speed**
- Uploads render through `components/StoreImage.tsx`. `priority` is for the one largest image only.
- Provider scripts, floating buttons and the cookie banner wait for idle. Fonts are self-hosted; add a new family to `SELF_HOSTED_FONT_FAMILIES`.
- No entrance animation above the fold.

**Accessibility and SEO (CI measures these)**
- One `h1` per page, skip link first, labelled icon buttons, 4.5:1 text. Text on a merchant colour uses `readableTextOn`; accent-coloured text uses `text-accent-text`.
- Meta descriptions go through `plainDescription`. Private pages use `NOINDEX_METADATA`, which has no canonical.
- Anything fixed to the bottom offsets itself by `--cookie-banner-h` and `--bottom-nav-h`.
- Drawers and menus are `inert` while closed and use `useDialogBehavior`.

**Shop and cart**
- The price put in the cart is the discounted one; checkout recomputes everything.
- Offer a payment method only if its processor is usable. An outlet's delivery and pickup switches decide the fulfilment choices.
- Dates and slots use the shop's timezone. The server checks the slot again.
- Never hardcode a currency string: use `CurrencySymbol` / `lib/currency.ts`.
- `dark:` classes are not used; they would follow the visitor's OS.
- Merchant HTML goes through `sanitize-html` (browser) or `sanitize-html-server`; both share `sanitize-style`.
- A new third-party host needs a CSP entry in `next.config.ts`, or the script is blocked silently.
