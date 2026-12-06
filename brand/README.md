# Requital brand files

Requital's own logo, icons and colours. They are used only where Requital itself is shown: the merchant admin, the platform admin, Requital's own emails, the Shopify App Home page and the public privacy and support pages. **Never** on a merchant storefront, in a merchant's logo or in an email a shop sends to its customers.

`source/` holds the designer's files exactly as delivered; see `source/README.md`. Everything else is generated from them:

```bash
cd storefront && npm ci   # once: the script uses the sharp that Next installs there
node tools/brand/build-assets.js           # rebuild every file below
node tools/brand/build-assets.js --check   # fail if a committed SVG or TS copy is out of date
```

## Colours

| Name | Hex | Use |
|---|---|---|
| Teal | `#008080` | Primary on light backgrounds (admin buttons, links, logo accent) |
| Teal dark | `#006B6B` | Hover and pressed; teal text on white (6.33:1) |
| Ink | `#0A1618` | Headings, the logo on light backgrounds, dark surfaces |
| Mint | `#00D2B4` | Accent on dark backgrounds only (logo dots, platform admin accent) |
| Off-white | `#E6F7F5` | The logo on dark backgrounds |
| White | `#FFFFFF` | |

The typeface on the brand sheet (Nevera) is for the logo only; the logo files are outlines, so no font is needed.

## Files

| File | What |
|---|---|
| `svg/wordmark-r-{light,dark}.svg` | **The logo in use.** REQUITAL where the R mark (with its two dots) is the first letter, followed by EQUITAL from the designer's wordmark. The mark's letter body is scaled to the capital height on the same baseline (option A of three previews); its dots overshoot like in the mark; the R-to-E gap is the wordmark's own |
| `svg/requital-logo-stacked-{light,dark}.svg` | NOT USED (kept for reference): R above REQUITAL, which shows the R twice |
| `svg/requital-logo-horizontal-{light,dark}.svg` | NOT USED (kept for reference): R left, REQUITAL right, which shows the R twice |
| `svg/requital-icon-{light,dark}.svg` | The R mark alone |
| `svg/requital-wordmark-{light,dark}.svg` | REQUITAL alone |
| `svg/requital-tile-{dark,outline,teal-white,teal-dark}.svg` | The four app tiles from the brand sheet |
| `svg/favicon.svg` | The designer's 24px mark, off-white and mint on a rounded ink square |
| `ico/favicon.ico` | 16, 32 and 48px |
| `png/apple-touch-icon-180.png`, `png/icon-{192,512}.png`, `png/icon-maskable-{192,512}.png` | Home screen and PWA icons |
| `png/shopify-app-icon-1200.png` | The Shopify app icon (see below) |
| `png/og-admin-1200x630.png` | Link preview for admin.requital.io (the R wordmark) |
| `png/email-wordmark-r-{light,dark}@2x.png` | Email logos (the R wordmark), 400 by 82 px, shown at 200 by 41. Emails use the dark one on an ink header |
| `png/email-logo-{light,dark}@2x.png` | NOT USED by new emails (the old horizontal lockup); still served so emails already delivered keep their image |
| `png/logo-stacked-{light,dark}@2x.png` | NOT USED (kept for reference) |

"light" means for light backgrounds (ink and teal), "dark" for dark backgrounds (off-white and mint). All SVGs have a tight viewBox and no metadata.

The R icon alone is used only where a square is needed: the favicon, the app, PWA and apple icons, the Shopify app icon and the admin top bar on phones. Everywhere the name is shown, the R wordmark is used.

The admin serves copies: `admin/app/{favicon.ico,icon.svg,apple-icon.png,opengraph-image.png}` (Next metadata files), `admin/public/brand/*` (manifest icons, the email logos, SVG logos) and draws the logo inline from `admin/lib/brand-logo-paths.ts` through `admin/components/brand/RequitalLogo.tsx`. The backend's Shopify App Home page embeds `backend/src/common/brand-logo-svg.ts`; emails link to `https://admin.requital.io/brand/email-wordmark-r-dark@2x.png` (`backend/src/common/brand-email.ts`).

## Shopify app icon

Upload `png/shopify-app-icon-1200.png` in the Shopify Dev Dashboard: the app, then **Settings**, then **App icon** (1200 by 1200 PNG). The App Store listing takes the same file. The embedded App Home page does not use it: Shopify shows the uploaded icon in its own navigation, and the page itself shows the R wordmark.
