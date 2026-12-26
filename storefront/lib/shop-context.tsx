"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { getRegions, getShop, getThemeConfig, listActiveAutoDiscounts, listOutlets } from "./api";
import { colorSchemeFor, resolveSchemeCssVars, resolveThemeCssVars } from "./theme-css-vars";
import { applyMotionCssVars, applyScrollBehavior } from "./motion";
import { applyRadiusCssVars, resolveThemeRadius } from "./radius";
import { applyDensityCssVars } from "./density";
import { applyCardHoverCssVars } from "./card-hover";
import { applyThemeToShop } from "./theme-shop";
import { captureReferralFromUrl } from "./referral";
import { captureAttribution } from "./attribution";
import { isTrustedAdminOrigin } from "./theme-preview-origin";
import { resolveScheme } from "./theme-color-scheme";
import { resolveLetterSpacing, resolveLineHeight, resolveScaleSizes, resolveTypographyPairing } from "./theme-typography";
import { basePathOf } from "./i18n/address";
import { fontStack } from "./i18n/fonts";
import { useLanguage } from "./i18n";
import { getPageLanguage, serverText, setPageLanguage } from "./i18n/text";
import { themeConfigIn } from "./i18n/theme";
import type { AutoDiscount, Collection, MenuItem, Outlet, RegionsResponse, Shop } from "./types";
import type { ShopInitialData } from "./shop-initial-data";
import type { ColorScheme, HeadingTextPreset, ThemeConfig } from "./theme-config-types";

interface ShopContextValue {
  shopSlug: string;
  // Internal links must adapt to how THIS request reached the app:
  // proxy.ts rewrites a hostname-resolved request (subdomain/custom domain)
  // onto /[shop]/... server-side, invisibly to the browser's own address
  // bar — so on that path, an internal href must be root-relative (no
  // prefix), since the browser has no /{shop} in its URL to begin with. But
  // proxy.ts deliberately leaves bare localhost/127.0.0.1 alone (no per-shop
  // host to resolve there), so local dev and the e2e suite (see
  // e2e/urls.ts) still navigate via a literal /{shop}/... path, where the
  // browser's address bar DOES carry the prefix — an unprefixed href there
  // would 404. shopBasePath is "" in the first case, "/${shopSlug}" in the
  // second, detected from the CURRENT pathname (the one signal available
  // that's always correct regardless of which flow got us here). On an Arabic
  // page it ends in "/ar" (lib/i18n/address.ts), so every link stays in Arabic.
  shopBasePath: string;
  shop: Shop | null;
  outlets: Outlet[];
  loading: boolean;
  error: string | null;
  // New visual theme builder's published (or, in ?preview=true mode, draft)
  // config — null for a shop that's never published a new-system theme, in
  // which case every consumer falls back to its existing legacy dispatch
  // (shop.homepageLayout/topBarLayout/footerLayout/etc.). See
  // app/[shop]/page.tsx, TopBar.tsx, Footer.tsx.
  themeConfig: ThemeConfig | null;
  // True only when this page was loaded as the admin builder's live
  // preview iframe (?preview=true). Gates the postMessage listener below
  // and SectionWrapper's click-to-select reverse channel — never true for
  // a real shopper's storefront visit.
  previewMode: boolean;
  // The previewing staff member's own JWT, carried in via ?previewToken=
  // (see admin's PreviewFrame.tsx) — undefined outside preview mode. Every
  // fetch that's gated by PublicService.assertPublishedOrPreview (outlets,
  // menu, collections, products) needs this passed through so an unpublished
  // shop's own staff can preview it before ever going live; see that
  // method's own comment for why a bare ?preview=true flag isn't enough.
  previewToken: string | undefined;
  // Every live auto-apply discount for this shop, fetched once per session —
  // ProductCard/PDP compute their own struck-through price from this list
  // via lib/auto-discounts.ts, with zero customer action needed. Empty
  // array (not null) before the fetch resolves, same as `outlets`, since a
  // "no auto discounts yet" shop and "still loading" shop render identically
  // (no strikethrough) either way.
  autoDiscounts: AutoDiscount[];
  // The regions (emirates, provinces, governorates) of this shop's own country,
  // for address forms. Empty while loading, and for a shop whose country has no
  // region model; the address forms then simply omit the field. `regionLabel`
  // is what that country calls them ("Emirate", "Governorate", ...).
  regions: RegionsResponse["regions"];
  regionLabel: string;
  // Server-fetched header nav (lib/shop-initial-data.ts), for the published shop
  // only: undefined in a preview session or when that fetch failed, and the nav
  // components then fetch it themselves.
  initialMenu: MenuItem[] | undefined;
  initialTopCollections: Collection[] | undefined;
}

const ShopContext = createContext<ShopContextValue | null>(null);

// resolveThemeCssVars now lives in lib/theme-css-vars.ts (non-"use client")
// so app/[shop]/layout.tsx can emit these server-side; re-exported here
// (imported at the top of this file) since existing callers/tests import it
// from this module.
export { resolveThemeCssVars };

// Applies (or resets to Requital's teal default) the CSS custom properties
// every storefront component already reads via bg-accent/text-accent/etc.
// — see globals.css. Runs on every `shop` change, including the initial
// null state before the fetch resolves, so a client-side navigation between
// two different shops' storefronts in the same tab can never leave a
// previous tenant's colors/font applied while the next one loads (an SPA-
// specific leak a plain "only set if present" effect would have).
function applyTheme(shop: Shop | null) {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(resolveThemeCssVars(shop, getPageLanguage()))) {
    root.style.setProperty(name, value);
  }
}

// Layout mode's 13 categories (button shape, button fill, icon style,
// homepage layout, ...) are the legacy `themesettings` row, admin-side
// lifted into useThemeEditor.legacyTheme and posted here as
// {type: "legacy-theme-update", legacyTheme} (see PreviewFrame.tsx's own
// comment on why this is a second message type rather than folded into
// theme-config-update — two genuinely different JSON shapes from two
// different backend endpoints).
//
// Every one of these field names already exists on Shop itself
// (storefront/lib/types.ts) — a live (non-preview) storefront visit already
// gets the current values for free from GET /public/:shopSlug, and every
// consumer already reads them off `shop` directly (iconStyleProps(shop?.
// iconStyle, ...) in ThemeDrivenHeader, storeButtonClassName(shop) in
// button-style.ts, the shop.homepageLayout dispatch in app/[shop]/page.tsx,
// etc.) — not off some separate concept. So rather than introduce a second,
// parallel "legacyTheme" context field nothing else would read (which would
// just create a NEW inconsistency between two copies of the same data),
// the postMessage handler merges the received fields straight into `shop`
// state. That's what makes this fix cover all 13 categories at once: every
// one of those pre-existing shop.* consumers starts reflecting live
// Layout-mode edits in preview for free, not just the two new CSS vars
// below.
const LEGACY_THEME_SHOP_FIELDS = [
  "homepageLayout",
  "homeTabMode",
  "topBarLayout",
  "iconStyle",
  "buttonRadius",
  "buttonFill",
  "pdpLayout",
  "cartLayout",
  "footerLayout",
  "headerDensity",
  "footerDensity",
  "collectionsGridColumns",
  "collectionsGridGap",
  "collectionsGridShowTitle",
  "collectionsGridImageAspectRatio",
] as const satisfies readonly (keyof Shop)[];

function mergeLegacyThemeIntoShop(shop: Shop, legacyTheme: Record<string, unknown>): Shop {
  const patch: Partial<Shop> = {};
  for (const field of LEGACY_THEME_SHOP_FIELDS) {
    if (field in legacyTheme) (patch as Record<string, unknown>)[field] = legacyTheme[field];
  }
  return { ...shop, ...patch };
}

const BUTTON_RADIUS_PX: Record<string, string> = {
  sharp: "0px",
  rounded: "8px",
  pill: "9999px",
};

// New, additive wiring surface: the pre-existing legacy consumers above
// (storeButtonClassName, iconStyleProps, the homepageLayout dispatch) are
// class/prop-based, not CSS vars, and already cover the OLD, non-theme-
// builder rendering path (ClassicHero, checkout, cart, PDP). The new
// theme-driven sections (HeroSection/ProductGridSection/NewsletterSection)
// have no legacy-aware button styling at all — these two vars are what
// let THOSE components' buttons respect Layout mode's Button shape/fill
// too. Deliberately takes legacy precedence over the new Buttons category's
// own --theme-radius (set in applyThemeConfigOverrides) for these two
// properties specifically — Button shape/fill is what this fix is actually
// about, and --theme-radius is otherwise always present once a shop has
// any theme.config at all, which would silently shadow legacy forever
// otherwise. A real, flagged precedence call between two independently-
// editable systems, not an oversight.
function applyLegacyThemeOverrides(shop: Shop | null) {
  const root = document.documentElement;
  root.style.setProperty("--theme-btn-primary-radius", BUTTON_RADIUS_PX[shop?.buttonRadius ?? "rounded"] ?? "8px");
  root.style.setProperty("--theme-btn-fill", shop?.buttonFill ?? "solid");
}

const PAGE_WIDTH_PX: Record<ThemeConfig["globalSettings"]["pageLayout"]["width"], string> = {
  narrow: "960px",
  normal: "1280px",
  wide: "1600px",
};

const HEADING_KEYS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;

function applyHeadingPreset(root: CSSStyleDeclaration, key: string, preset: HeadingTextPreset) {
  root.setProperty(`--text-${key}-size`, `${preset.size}px`);
  root.setProperty(`--text-${key}-line-height`, String(resolveLineHeight(preset.lineHeight)));
  root.setProperty(`--text-${key}-letter-spacing`, resolveLetterSpacing(preset.letterSpacing));
  root.setProperty(`--text-${key}-transform`, preset.case === "uppercase" ? "uppercase" : "none");
  // Each heading level independently picks the heading or accent font role
  // (HeadingTextPreset.font) — resolved to whichever of those two roles'
  // already-loaded font vars it names, so h1-h6 can genuinely differ from
  // each other, not just share one global heading font.
  root.setProperty(`--text-${key}-font`, preset.font === "accent" ? "var(--theme-accent-font, inherit)" : "var(--theme-heading-font, inherit)");
}

// next/font/google requires statically-known font imports at build time —
// it cannot load a font chosen at runtime from DB-stored config (that's how
// the legacy shop.fontFamily/--font-sans mechanism works, and why it's
// limited to a curated 4-font list). A dynamic <link> tag is the standard
// workaround, at the cost of next/font's self-hosting/layout-shift-avoidance
// benefits — the accepted trade-off for arbitrary Google Fonts selection.
// Module-level Set (not component state) so the same family is never
// injected twice across re-renders or shop navigations in one tab session.
const loadedGoogleFonts = new Set<string>();
// Families app/layout.tsx already self-hosts (next/font/local, all used weights).
// A theme that names one of them must NOT also pull Google's copy: the extra
// @font-face rules join the same family (names match case-insensitively), the
// browser re-matches against faces it has not downloaded yet, falls back for a
// moment and re-wraps every line of text after first paint (a layout shift on
// every page, 0.19 at 320px for the cookie banner alone).
export const SELF_HOSTED_FONT_FAMILIES = ["inter", "poppins", "playfair display", "roboto", "geist mono"];
export function needsGoogleFont(family: string | undefined): boolean {
  return !!family && !SELF_HOSTED_FONT_FAMILIES.includes(family.trim().toLowerCase());
}
function loadGoogleFont(family: string | undefined) {
  if (!family || !needsGoogleFont(family) || loadedGoogleFonts.has(family)) return;
  loadedGoogleFonts.add(family);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, "+")}:wght@400;500;600;700&display=swap`;
  document.head.appendChild(link);
}

// resolveSchemeCssVars now lives in lib/theme-css-vars.ts (non-"use client")
// so app/[shop]/layout.tsx's Server Component can use it for the pre-paint
// <style>. Re-exported here for existing importers / shop-context.test.ts.
export { resolveSchemeCssVars };

// New visual theme builder's global settings — applied as a second, smaller
// layer on top of applyTheme() above (not folded into resolveThemeCssVars,
// which stays a pure function with existing unit test coverage keyed on
// `Shop` alone) only when a shop has a published/previewed theme. Section
// components read --theme-radius/--theme-body-font/--theme-heading-font
// directly; --color-accent/--color-accent-hover are the same vars every
// existing themed element already reads.
function applyThemeConfigOverrides(config: ThemeConfig | null) {
  const root = document.documentElement;
  const g = config?.globalSettings;
  if (!g) return;

  // Default active scheme is the first entry in colorSchemes — there's no
  // separate "defaultSchemeId" field; a section/badge/drawer/popover can
  // still reference a different scheme by id via its own schemeId (see
  // theme-color-scheme.ts's resolveScheme, used at those call sites).
  const scheme = resolveScheme(g.colorSchemes[0]?.id, g.colorSchemes);
  const schemeVars = resolveSchemeCssVars(scheme);
  for (const [name, value] of Object.entries(schemeVars)) {
    root.style.setProperty(name, value);
  }

  // Legacy-path CTA colour + font. `storeButtonClassName()` and
  // `form-styles.ts`'s `BUTTON_PRIMARY_CLASS` (PDP add-to-cart / buy-now,
  // cart + drawer checkout buttons, all three checkout submit paths,
  // account/auth forms, order tracking, the survey) resolve to
  // --color-button* / --color-add-to-cart-*; non-section pages render in
  // --font-sans. Those are the legacy Appearance-Color / shop.fontFamily
  // fields — on a published Sections theme the primary CTA and body text
  // should be the theme's, not the legacy defaults. applyTheme() re-runs in
  // the same merged effect and always resets all of these from the legacy
  // fields first, so a shop with NO published theme is byte-identical (this
  // block never runs — `g` is undefined). See resolveThemeVarsWithScheme()
  // in theme-css-vars.ts for the matching pre-paint SSR values.
  if (schemeVars["--color-accent"]) {
    root.style.setProperty("--color-button", schemeVars["--color-accent"]);
    root.style.setProperty("--color-add-to-cart-button", schemeVars["--color-accent"]);
    root.style.setProperty("--color-button-foreground", schemeVars["--color-accent-foreground"]);
    root.style.setProperty("--color-add-to-cart-text", schemeVars["--color-accent-foreground"]);
  }

  // Popovers/modals surface — mega-menu flyout, nav dropdown panel, header
  // search results. globalSettings.popovers.schemeId was a dead setting; it is
  // wired here now.
  // Falls back to the default active scheme so a themed shop that never
  // picked a popover scheme still gets themed popovers, not hardcoded white.
  // --color-popover-border is only overridden when the scheme defines one;
  // otherwise it keeps its globals.css default (#e4e4e7, the old hardcoded
  // value).
  const popoverScheme = resolveScheme(g.popovers?.schemeId, g.colorSchemes) ?? scheme;
  if (popoverScheme) {
    root.style.setProperty("--color-popover", popoverScheme.background);
    root.style.setProperty("--color-popover-fg", popoverScheme.text);
    if (popoverScheme.border) root.style.setProperty("--color-popover-border", popoverScheme.border);
  }

  // §8.18 follow-up — cart drawer surface (drawers.schemeId, previously dead).
  // Same fallback-to-active-scheme shape as popovers, so a shop whose
  // drawers.schemeId still points at the default active scheme is unchanged.
  const drawerScheme = resolveScheme(g.drawers?.schemeId, g.colorSchemes) ?? scheme;
  if (drawerScheme) {
    root.style.setProperty("--color-drawer", drawerScheme.background);
    root.style.setProperty("--color-drawer-fg", drawerScheme.text);
    if (drawerScheme.border) root.style.setProperty("--color-drawer-border", drawerScheme.border);
  }

  root.style.setProperty("--theme-max-width", PAGE_WIDTH_PX[g.pageLayout?.width ?? "normal"]);

  // Phase B1 — the discounted-price colour (ProductCard.tsx's PriceDisplay
  // reads `text-sale-price`). Always written (overwrite-healed on cross-shop
  // nav, like the scheme vars); unset ⇒ #dc2626 = the old hardcoded
  // `text-red-600`.
  root.style.setProperty("--color-sale-price", g.prices?.salePriceColor || "#dc2626");

  // Phase B1 — typography.pairing: when a bundle resolves, it sources the 4
  // font roles and the per-role bodyFont/headingFont/accentFont/subheadingFont
  // reads below are skipped. Unset ⇒ those per-role blocks run as today.
  const pairing = resolveTypographyPairing(g.typography?.pairing);
  const bodyFontName = pairing?.bodyFont ?? g.typography?.bodyFont;
  const headingFontName = pairing?.headingFont ?? g.typography?.headingFont;
  const accentFontName = pairing?.accentFont ?? g.typography?.accentFont;
  if (bodyFontName) {
    loadGoogleFont(bodyFontName);
    root.style.setProperty("--theme-body-font", fontStack(bodyFontName, getPageLanguage()));
    // Non-section pages (account / cart / checkout / auth / tracking /
    // survey) render in --font-sans, not the pairing. Point it at the
    // pairing's body font so those pages match the themed sections.
    // applyTheme() resets --font-sans from shop.fontFamily first, so a
    // shop with no published theme is unchanged.
    root.style.setProperty("--font-sans", fontStack(bodyFontName, getPageLanguage()));
  }
  if (headingFontName) {
    loadGoogleFont(headingFontName);
    root.style.setProperty("--theme-heading-font", fontStack(headingFontName, getPageLanguage()));
  }
  // accentFont had no reader at all until this fix — HeadingTextPreset.font
  // can name "accent" per heading level (see applyHeadingPreset above), and
  // Buttons > Primary's font role (below) can too.
  if (accentFontName) {
    loadGoogleFont(accentFontName);
    root.style.setProperty("--theme-accent-font", fontStack(accentFontName, getPageLanguage()));
  }
  if (g.typography?.paragraph) {
    root.style.setProperty("--text-paragraph-size", `${g.typography.paragraph.size}px`);
    root.style.setProperty("--text-paragraph-line-height", String(resolveLineHeight(g.typography.paragraph.lineHeight)));
  }
  // Phase B1 — typography.baseFontSize overrides the paragraph size when set.
  if (g.typography?.baseFontSize) {
    root.style.setProperty("--text-paragraph-size", `${g.typography.baseFontSize}px`);
  }
  // Phase B1 — typography.scale: overrides ONLY --text-h{n}-size from a
  // per-scale px table; applyHeadingPreset still drives line-height /
  // letter-spacing / transform / font-role from the stored preset (which is
  // never mutated). Unset ⇒ applyHeadingPreset writes preset.size, today's
  // behaviour.
  const scaleSizes = resolveScaleSizes(g.typography?.scale);
  for (const key of HEADING_KEYS) {
    const preset = g.typography?.[key];
    if (preset) applyHeadingPreset(root.style, key, preset);
    if (scaleSizes) root.style.setProperty(`--text-${key}-size`, `${scaleSizes[key]}px`);
  }

  // Buttons — --theme-radius has been read by half a dozen section
  // components (Hero's CTA, Newsletter, FeaturedCollections/ProductGrid/
  // ImageText images, ...) since the visual theme builder shipped, but
  // nothing ever actually called setProperty for it — a real, confirmed
  // gap (grep found only comments referencing it, no write site), not a
  // guess. Sourced from the primary button style since that's what every
  // one of those call sites is really styling.
  if (g.buttons?.primary) {
    // Phase B1 — `buttons.primary.cornerRadius` ALWAYS drives --theme-radius
    // (buttons, the newsletter input, the Featured/ImageText/ProductGrid
    // section image containers) unless the merchant explicitly turns on
    // `radius.applyToButtons`, in which case the radius scale's md value
    // takes over. No seed sentinel. See resolveThemeRadius in lib/radius.ts.
    root.style.setProperty("--theme-radius", resolveThemeRadius(g.radius, g.buttons.primary.cornerRadius));
    root.style.setProperty("--theme-button-border-width", `${g.buttons.primary.borderThickness}px`);
    root.style.setProperty("--theme-button-text-transform", g.buttons.primary.case === "uppercase" ? "uppercase" : "none");
    root.style.setProperty("--theme-button-font", g.buttons.primary.font === "accent" ? "var(--theme-accent-font, inherit)" : "var(--theme-body-font, inherit)");
    // §8.13.C item 9 — pill buttons. Set only when opted in; cleared
    // otherwise so switching away from a pill theme (or a preview that drops
    // the flag) doesn't leave the var on :root. themeButtonBaseStyle reads it
    // as a fallback between the legacy shape var and --theme-radius, so unset
    // ⇒ today's radius exactly.
    // An explicit shape wins over the older pill switch.
    if (g.buttons.primary.pill === true && !g.buttons.shape) {
      root.style.setProperty("--theme-button-pill-radius", `${g.buttons.pillCornerRadius ?? 9999}px`);
    } else {
      root.style.removeProperty("--theme-button-pill-radius");
    }
  }

  // buttons.secondary is read directly by resolveSecondaryButtonStyle
  // (§8.13.C item 2) at its one consumer (FeaturedCollectionsSection's
  // view_all_button style: 'button'), so it needs no CSS var here — it's a
  // per-render-site resolver call, not a global var like buttons.primary's.

  // Icons: no CSS var here — lucide's strokeWidth is a numeric SVG prop,
  // not something a CSS custom property can feed into a React component
  // prop. ThemeDrivenHeader.tsx/SearchBar.tsx read
  // themeConfig.globalSettings.icons.stroke directly via useShop() instead
  // (see theme-element-style.ts's resolveIconStrokeWidth).

  // Logo — desktopHeight/mobileHeight had no reader either; ThemeDrivenHeader
  // rendered the logo at a hardcoded height regardless of this setting.
  if (g.logo) {
    root.style.setProperty("--theme-logo-height", `${g.logo.desktopHeight}px`);
    root.style.setProperty("--theme-logo-height-mobile", `${g.logo.mobileHeight}px`);
  }

  // Product card hover — same "hardcoded class instead of the setting"
  // gap as --theme-radius; ProductGridSection previously always applied
  // `group-hover:scale-[1.04]` regardless of this field's value. Resolver +
  // SPA-leak clear live in lib/card-hover.ts (post-G0 batch extraction).
  applyCardHoverCssVars(root.style, g.animations?.cardHoverEffect);

  // productCardTransition gates whether the hover transform above animates
  // or snaps instantly — ProductGridSection previously hardcoded
  // `transition-transform duration-300` on every card image regardless of
  // this boolean, so turning it off in Theme Settings did nothing.
  root.style.setProperty(
    "--theme-card-hover-transition-duration",
    // Phase A — still a hard 0ms when the merchant turns the toggle off;
    // otherwise defer to the motion token (300ms fallback = today).
    g.animations?.productCardTransition === false ? "0ms" : "var(--motion-duration-base, 300ms)",
  );

  // animations.pageTransition and animations.addToCart have no CSS var
  // here — this storefront has no route-transition wrapper and no
  // add-to-cart flying/motion animation anywhere in its codebase for either
  // toggle to gate (confirmed via grep). Building those animation systems
  // from scratch is a new feature, not a wiring fix; flagged rather than
  // fabricated, same reasoning as buttons.secondary/pillCornerRadius above.
}

// Phase A (motion foundation) — writes the --motion-* token table (desktop +
// the sub-640px `-m` mobile tier) from globalSettings.motion, and clears any
// --motion-* prop this theme doesn't define (SPA-leak guard). Runs in the same
// merged [shop, themeConfig] effect as applyThemeConfigOverrides. When `motion`
// is unset / {} / has no known `intensity`, nothing is written — every
// `var(--motion-*, <literal>)` across globals.css + the components then
// resolves to its literal fallback (= today's exact value), so the storefront
// renders byte-identically. The set/clear loop is applyMotionCssVars in
// lib/motion.ts (unit-tested there, incl. the set-then-unset transition).
function applyMotionOverrides(config: ThemeConfig | null) {
  applyMotionCssVars(document.documentElement.style, config?.globalSettings?.motion);
  applyScrollBehavior(document.documentElement.style, config?.globalSettings?.motion); // §8.13.C item 8
}

// Phase B1 (design-token foundation) — writes the --theme-round-sm/-md/-lg
// scale from globalSettings.radius, and clears any this theme doesn't define
// (SPA-leak guard). `radius` unset / {} / no `preset` ⇒ nothing written ⇒
// every `var(--theme-round-*, <literal>)` in the `.theme-round-*` classes
// resolves to its pre-B1 literal. (The name is --theme-round-*, NOT --radius-*:
// the latter is a Tailwind v4 theme namespace and would move every `rounded-*`
// utility site-wide — B1's original bug, fixed in the follow-up hotfix.)
// `applyToButtons` is NOT handled here — it
// gates the --theme-radius bridge inside applyThemeConfigOverrides. Set/clear
// loop is applyRadiusCssVars in lib/radius.ts (unit-tested, incl. the
// set-then-unset transition).
function applyRadiusOverrides(config: ThemeConfig | null) {
  applyRadiusCssVars(document.documentElement.style, config?.globalSettings?.radius);
}

// Phase B2 (design-token foundation) — writes --section-py / --grid-gap /
// --grid-gap-m / --section-heading-gap from globalSettings.density, and clears
// any this theme doesn't define (SPA-leak guard). `density` unset / {} / no
// `preset` ⇒ nothing written ⇒ every `.theme-section-py` / `.theme-grid-gap` /
// `.theme-heading-gap` class falls back to its pre-B2 Tailwind literal. Set/
// clear loop is applyDensityCssVars in lib/density.ts (unit-tested, incl. the
// set-then-unset transition).
function applyDensityOverrides(config: ThemeConfig | null) {
  applyDensityCssVars(document.documentElement.style, config?.globalSettings?.density);
}

export function ShopProvider({
  shopSlug,
  initialData,
  children,
}: {
  shopSlug: string;
  // Server-fetched starting state (lib/shop-initial-data.ts). Optional: without it the
  // provider behaves exactly as it did before (loading until its own fetches resolve).
  initialData?: ShopInitialData;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const language = useLanguage();
  setPageLanguage(language);
  const shopBasePath = basePathOf(pathname, shopSlug, language);
  const urlPreview = searchParams.get("preview") === "true";
  const urlThemeId = searchParams.get("themeId");
  const urlToken = searchParams.get("previewToken") ?? undefined;

  // The seed is the PUBLISHED shop/theme. A theme-builder preview iframe (?preview=true)
  // needs the draft theme and its token-gated reads, so it ignores the seed and takes the
  // original path (skeleton, then its own fetches) untouched. A preview session restored
  // from sessionStorage is only known after mount; it changes the fetch keys below, which
  // re-fetches with the token the same way it always did.
  const seed = initialData && initialData.shopSlug === shopSlug && !urlPreview ? initialData : null;
  const [ownShop, setShop] = useState<Shop | null>(seed?.shop ?? null);
  const [outlets, setOutlets] = useState<Outlet[]>(seed?.outlets ?? []);
  const [autoDiscounts, setAutoDiscounts] = useState<AutoDiscount[]>([]);
  const [regionsRes, setRegionsRes] = useState<RegionsResponse | null>(null);
  const [loading, setLoading] = useState(!seed);
  const [error, setError] = useState<string | null>(null);
  const [ownTheme, setThemeConfig] = useState<ThemeConfig | null>(seed?.themeConfig ?? null);
  // The fetch keys the current state already answers. An effect whose key matches skips its
  // request: the server rendered this request moments ago, so a client round trip on mount
  // would only repeat it. Keyed (not a "first run" flag) so React strict mode's double
  // effect run does not refetch and flash.
  const shopKeyHeld = useRef<string | null>(seed ? `${shopSlug}|` : null);
  const themeKeyHeld = useRef<string | null>(seed ? `${shopSlug}|false|` : null);
  // The builder has posted what is on its screen: a slower fetch of the saved draft must not undo it.
  const builderConfig = useRef(false);

  // Bug 3 root cause: every internal <Link> in this app (MenuBar, product/
  // collection cards, search results, ...) is a plain shop-relative path
  // with no query string — none of them carry ?preview=true&themeId=...
  // forward. The admin builder's iframe only ever sets those params on its
  // OWN initial src (PreviewFrame.tsx); the instant a merchant clicks any
  // in-preview link to a collection/product page, that next page's own
  // useSearchParams() sees no preview params at all, previewMode flips to
  // false, and every preview-gated behavior (data-requital-editable
  // attributes, PreviewInteraction's double-click select, the
  // theme-config-update postMessage listener above) turns off for the rest
  // of the session — permanently, since nothing ever re-adds the params.
  // Fixed at the root rather than threading a query string through every
  // Link call site: once a real preview session is observed in the URL,
  // it's persisted to sessionStorage (scoped per shop, same convention as
  // cart.tsx/CookieConsentBanner's own scoped keys) and used as a fallback
  // whenever a later same-tab navigation's URL has no preview params of its
  // own. The URL always wins when it does carry real params (a fresh
  // ?preview=true visit, or the page-switcher below setting a new src).
  const sessionKey = `requital_preview_session:${shopSlug}`;
  const [restoredPreview, setRestoredPreview] = useState<{ themeId: string; token: string | undefined } | null>(null);

  useEffect(() => {
    if (urlPreview && urlThemeId) {
      sessionStorage.setItem(sessionKey, JSON.stringify({ themeId: urlThemeId, token: urlToken ?? null }));
      return;
    }
    try {
      const raw = sessionStorage.getItem(sessionKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { themeId: string; token: string | null };
        setRestoredPreview({ themeId: parsed.themeId, token: parsed.token ?? undefined });
      }
    } catch {
      // malformed/inaccessible sessionStorage - just stay out of preview mode
    }
  }, [sessionKey, urlPreview, urlThemeId, urlToken]);

  const preview = urlPreview || restoredPreview !== null;
  const previewThemeId = urlPreview ? urlThemeId : (restoredPreview?.themeId ?? null);
  const previewToken = urlPreview ? urlToken : restoredPreview?.token;
  // A published theme arrives in the language of the page. The builder's draft carries both.
  const themeConfig = useMemo(() => (ownTheme && preview ? themeConfigIn(ownTheme, language === "ar") : ownTheme), [ownTheme, preview, language]);
  const shop = useMemo(() => applyThemeToShop(ownShop, themeConfig), [ownShop, themeConfig]);

  useEffect(() => {
    // Runs on every page under this shop, not just checkout — a ?ref=<code>
    // can land on any page (product link, homepage) and must survive
    // browsing until checkout. See lib/referral.ts.
    captureReferralFromUrl(shopSlug);
    // MKT-14: same lifecycle for first/last-touch UTM + referrer. First-party
    // storage only; click ids are forwarded to nobody without consent.
    captureAttribution(shopSlug);
  }, [shopSlug]);

  useEffect(() => {
    const key = `${shopSlug}|${previewToken ?? ""}`;
    if (shopKeyHeld.current === key) return;
    setLoading(true);
    setError(null);
    setShop(null);
    Promise.all([getShop(shopSlug), listOutlets(shopSlug, previewToken)])
      .then(([shopRes, outletsRes]) => {
        shopKeyHeld.current = key;
        setShop(shopRes);
        setOutlets(outletsRes);
      })
      .catch((err) => setError(err instanceof Error ? err.message : serverText("Failed to load shop")))
      .finally(() => setLoading(false));
  }, [shopSlug, previewToken]);

  // Separate fetch from getShop/listOutlets above — a themeConfig fetch
  // failure (e.g. a stale/invalid preview themeId) shouldn't surface as a
  // whole-shop error page, it should just fall back to null (legacy
  // rendering). Re-fires when the preview query params change (the admin
  // editor's iframe src always carries a fixed themeId per session, but this
  // still needs to react to a genuine navigation between two preview
  // sessions or into/out of preview mode). This initial fetch covers a
  // direct refresh/navigation into the preview iframe; the postMessage
  // listener below overrides it after that with zero network round-trips,
  // per the spec's "no saving required to see changes in preview."
  useEffect(() => {
    const key = `${shopSlug}|${preview}|${previewThemeId ?? ""}`;
    if (themeKeyHeld.current === key) return;
    getThemeConfig(shopSlug, {
      preview,
      themeId: previewThemeId ? Number(previewThemeId) : undefined,
    })
      .then((res) => {
        themeKeyHeld.current = key;
        if (!builderConfig.current) setThemeConfig(res);
      })
      .catch(() => !builderConfig.current && setThemeConfig(null));
  }, [shopSlug, preview, previewThemeId]);

  // Separate fetch from getShop/listOutlets above, same reasoning as
  // themeConfig's own separate effect — a failure here shouldn't surface as
  // a whole-shop error page, just no struck-through pricing anywhere.
  useEffect(() => {
    listActiveAutoDiscounts(shopSlug)
      .then(setAutoDiscounts)
      .catch(() => setAutoDiscounts([]));
  }, [shopSlug]);

  // Same reasoning again: a failed regions fetch must not take the shop down. The
  // address forms just lose the region field, and the server says so if one was
  // required.
  useEffect(() => {
    getRegions(shopSlug)
      .then(setRegionsRes)
      .catch(() => setRegionsRes(null));
  }, [shopSlug]);

  // Live preview sync — only registered in preview mode, never for a real
  // shopper visit. Validates event.origin against the known admin
  // origin(s) before accepting a config update; an untrusted origin (or a
  // malformed payload) is silently ignored, not applied.
  useEffect(() => {
    if (!preview) return;
    function handleMessage(event: MessageEvent) {
      if (!isTrustedAdminOrigin(event.origin)) return;
      if (event.data?.type === "theme-config-update" && event.data.config) {
        builderConfig.current = true;
        setThemeConfig(event.data.config as ThemeConfig);
      }
      if (event.data?.type === "legacy-theme-update" && event.data.legacyTheme) {
        setShop((prev) => (prev ? mergeLegacyThemeIntoShop(prev, event.data.legacyTheme) : prev));
      }
    }
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [preview]);

  // One effect, both deps: applyTheme (Appearance Colors) and
  // applyThemeConfigOverrides (the published theme's color scheme) both
  // write shared surface vars (--background, --color-header,
  // --color-header-fg, --color-product-name, --color-accent*). Running them
  // in a fixed order in a single effect keyed on BOTH inputs means the
  // scheme always re-applies last — so editing a Layout-mode setting in the
  // builder (which updates `shop` via mergeLegacyThemeIntoShop and would
  // otherwise re-run applyTheme alone) can't leave the scheme's colors
  // clobbered until the next theme-config-update message.
  useEffect(() => {
    applyTheme(shop);
    applyLegacyThemeOverrides(shop);
    applyThemeConfigOverrides(themeConfig);
    applyMotionOverrides(themeConfig);
    applyRadiusOverrides(themeConfig);
    applyDensityOverrides(themeConfig);
    // After every colour writer has run: a dark page gets color-scheme: dark
    // (form controls and autofill), matching the pre-paint style block.
    const root = document.documentElement;
    root.style.colorScheme = colorSchemeFor(getComputedStyle(root).getPropertyValue("--background"));
  }, [shop, themeConfig]);

  return (
    <ShopContext.Provider
      value={{
        shopSlug,
        shopBasePath,
        shop,
        outlets,
        loading,
        error,
        themeConfig,
        previewMode: preview,
        previewToken,
        autoDiscounts,
        regions: regionsRes?.regions ?? [],
        regionLabel: serverText(regionsRes?.country?.regionLabel ?? "Region"),
        initialMenu: previewToken ? undefined : seed?.menu,
        initialTopCollections: previewToken ? undefined : seed?.topCollections,
      }}
    >
      {children}
    </ShopContext.Provider>
  );
}

export function useShop() {
  const ctx = useContext(ShopContext);
  if (!ctx) throw new Error("useShop must be used within ShopProvider");
  return ctx;
}
