---
paths:
  - "backend/src/{themes,theme}/**"
  - "admin/app/theme/**"
  - "admin/components/theme-builder/**"
  - "admin/lib/useThemeEditor*"
  - "admin/lib/theme/**"
  - "e2e/{theme-probe,tests/theme-*}*"
  - "storefront/components/{theme-sections,home-layouts}/**"
  - "storefront/components/{MenuBar,MobileNav,PreviewInteraction,TopBar,Footer}.tsx"
  - "storefront/lib/{theme-*,motion,radius,density,card-hover,product-card-style,product-badge,header-rows,nav-menu-style}*"
---
# Themes and the theme builder

Background: `docs/reference/theming.md`, `docs/plans/theme-templates-and-motion.md`.

- **Two systems, not merged.** A published Sections theme (`theme.config`) replaces the older layout settings (`shop.*`, `themesettings`) entirely. Always ask which one a setting belongs to. `ClassicHero` and `home-layouts/*` render only without a published theme.
- `theme.config` is never migrated. A new setting is optional, and leaving it out must render exactly as before. Mirror its type in backend, admin and storefront, and add the default only if it changes nothing.
- Every control is one `Field` in `admin/lib/theme/schema.ts`; panels, search and the guard test all read it. Build the storefront side first: `e2e/tests/theme-settings.spec.ts` sets every value on the real shop and fails for one that changes nothing. Fix the setting, never mark it `manual` to get it through.
- The builder writes only to the draft. Nothing in it may change the live shop before Publish, and an older layout setting it shows is saved in the theme, not on the shop (`storefront/lib/theme-shop.ts` reads the theme first).
- A template or an earlier version is shown as a proposal first; saving happens only after the owner says yes, as one undo step.
- Write CSS variables through the pure `resolve*CssVars` helpers and clear the ones a theme does not set, or they leak into the next theme.
- `lib/theme-css-vars.ts` runs on the server too, so the first paint has the right colours. Colours arrive as scheme values; legacy button variables are remapped from the active scheme.
- A template makes a new unpublished theme, or is applied to a draft with the shop's own words, photos and products kept; it never touches the live one. Copy in them states only what the platform does. Cloning remaps every id, including `header.settings.rows[].blockIds`.
- A new entrance animation goes in `ScrollAnimatedWrapper` and in the reduced-motion rule, or some visitors never see the section.
- Preview clicks are captured, and `setPointerCapture` timing differs on purpose: at once in `PreviewInteraction`, only after movement in `MobileNav`. Changing either breaks dragging or clicking.
- `PATCH /themes/:id` carries `revision`; a 409 is another window's save. Never drop the check.
- Header side tracks need a `max-content` floor and bounded content, or a wide menu hides the logo.
- A collection's `image` is its banner and `icon` its thumbnail (`lib/collection-thumb.ts`).
- One announcement bar: `header.settings.announcementBar`. The homepage "strip" is a separate section.
- Rich text allows only `color`, `font-size`, `font-family` and `text-align` styles.
- On a phone the builder has Preview, Sections and Design; one open section is the lower part of the screen, under a live preview. The phone check opens every panel and every part, so controls need 44 px and inputs 16 px there.
- `footer.settings.showPolicyLinks` is on in the templates and off when missing. Never put it in `DEFAULT_THEME_CONFIG`: that would change live footers.
