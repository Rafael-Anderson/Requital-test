---
paths:
  - "backend/src/{themes,theme}/**"
  - "admin/app/theme/**"
  - "admin/components/theme-builder/**"
  - "admin/lib/{useThemeEditor,useLegacyTheme,theme-*,header-footer-presets}*"
  - "storefront/components/{theme-sections,home-layouts}/**"
  - "storefront/components/{MenuBar,MobileNav,PreviewInteraction,TopBar,Footer}.tsx"
  - "storefront/lib/{theme-*,motion,radius,density,card-hover,product-card-style,product-badge,header-rows,nav-menu-style}*"
---
# Themes and the theme builder

Background: `docs/reference/theming.md`, `docs/plans/theme-templates-and-motion.md`.

- **Two systems, not merged.** A published Sections theme (`theme.config`) replaces the older layout settings (`shop.*`, `themesettings`) entirely. Always ask which one a setting belongs to. `ClassicHero` and `home-layouts/*` render only without a published theme.
- `theme.config` is never migrated. A new setting is optional, and leaving it out must render exactly as before. Mirror its type in backend, admin and storefront, and add the default only if it changes nothing.
- A setting needs a storefront consumer before it gets a control. Several older ones have none; check before trusting one.
- Write CSS variables through the pure `resolve*CssVars` helpers and clear the ones a theme does not set, or they leak into the next theme.
- `lib/theme-css-vars.ts` runs on the server too, so the first paint has the right colours. Colours arrive as scheme values; legacy button variables are remapped from the active scheme.
- Theme templates create a new unpublished theme and never touch the live one. Copy in them states only what the platform does. Cloning remaps every id, including `header.settings.rows[].blockIds`.
- A new entrance animation goes in `ScrollAnimatedWrapper` and in the reduced-motion rule, or some visitors never see the section.
- Preview clicks are captured, and `setPointerCapture` timing differs on purpose: at once in `PreviewInteraction`, only after movement in `MobileNav`. Changing either breaks dragging or clicking.
- Reordering saves at once, not on the autosave tick.
- Header side tracks need a `max-content` floor and bounded content, or a wide menu hides the logo.
- A collection's `image` is its banner and `icon` its thumbnail (`lib/collection-thumb.ts`).
- One announcement bar: `header.settings.announcementBar`. The homepage "strip" is a separate section.
- Rich text allows only `color`, `font-size`, `font-family` and `text-align` styles.
- On a phone the builder is four full screens behind its own bottom bar (Preview, Sections, Design, Settings); the preview stays mounted under the panel. A new setting is opened by the phone check by itself, so its controls need 44 px and its inputs 16 px there.
