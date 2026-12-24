import type { CSSProperties } from "react";
import { resolveLetterSpacing, resolveLineHeight } from "./theme-typography";
import type { ButtonHoverEffect, ButtonStyleSettings, TextLetterSpacing, TextLineHeight } from "./theme-config-types";

// Pure per-block style resolution for the theme builder's in-preview
// element editing (ElementSettingsPanel, admin-side) — a block's settings
// are free-form JSON (see backend theme-config.validation.ts's "shallow
// beyond structure" comment), so these fields have no schema of their own
// beyond what these functions choose to read. Kept separate from
// SectionWrapper's own section-level typography/background handling (which
// predates this and stays section-scoped) — this is specifically the
// per-element override layer selected via double-click in preview mode.
// Directly unit-tested, no DOM access, same convention as
// shop-context.tsx's resolveThemeCssVars.

export interface TextElementSettings {
  fontSize?: number;
  fontWeight?: string;
  color?: string;
  fontFamily?: string;
  letterSpacing?: TextLetterSpacing;
  textAlign?: "left" | "center" | "right";
  textTransform?: "none" | "uppercase";
  lineHeight?: TextLineHeight;
}

/** The theme's own fonts by role. Any other value is a font name from an older save. */
export const THEME_FONT_ROLES: Record<string, string> = {
  heading: "var(--theme-heading-font, inherit)",
  body: "var(--theme-body-font, inherit)",
  accent: "var(--theme-accent-font, inherit)",
};

export function resolveTextElementStyle(settings: Record<string, unknown>): CSSProperties {
  const s = settings as TextElementSettings;
  const style: CSSProperties = {};
  if (typeof s.fontSize === "number") style.fontSize = `${s.fontSize}px`;
  if (typeof s.fontWeight === "string") style.fontWeight = s.fontWeight;
  if (typeof s.color === "string") style.color = s.color;
  if (typeof s.fontFamily === "string") style.fontFamily = THEME_FONT_ROLES[s.fontFamily] ?? `"${s.fontFamily}", var(--theme-body-font, inherit)`;
  if (s.letterSpacing) style.letterSpacing = resolveLetterSpacing(s.letterSpacing);
  if (s.textAlign) style.textAlign = s.textAlign;
  if (s.textTransform === "uppercase") style.textTransform = "uppercase";
  if (s.lineHeight) style.lineHeight = resolveLineHeight(s.lineHeight);
  return style;
}

// Global Theme Settings > Buttons style (globalSettings.buttons.primary,
// applied via CSS vars set in shop-context.tsx's applyThemeConfigOverrides)
// — every primary-style button in a section (Hero CTA, Newsletter submit,
// ...) starts from this, then layers its own per-block override
// (resolveButtonElementStyle below) on top so a merchant who's customized
// one specific button still sees that win over the global default.
export function themeButtonBaseStyle(): CSSProperties {
  return {
    // --theme-button-pill-radius (§8.13.C item 9) is checked FIRST: it is set
    // by applyThemeConfigOverrides only when buttons.primary.pill is on (and
    // removed otherwise), so an opted-in pill wins over both the legacy
    // Layout-mode shape var and --theme-radius. When it is unset the chain is
    // `var(--theme-btn-primary-radius, var(--theme-radius, 8px))` —
    // byte-identical to before, keeping the legacy shape's documented
    // precedence over --theme-radius.
    borderRadius: "var(--theme-button-pill-radius, var(--theme-btn-primary-radius, var(--theme-radius, 8px)))",
    borderWidth: "var(--theme-button-border-width, 0px)",
    borderStyle: "solid",
    borderColor: "currentColor",
    textTransform: "var(--theme-button-text-transform, none)" as CSSProperties["textTransform"],
    fontFamily: "var(--theme-button-font, inherit)",
  };
}

export interface ButtonHoverClassResult {
  // Applied to the button element itself.
  className: string;
  // sweep/shine/icon-nudge is inert until the button becomes a stacking
  // context and needs relative+overflow-hidden to trap the pseudo-element,
  // or (icon-nudge) group-hover on a real trailing icon child.
  showIcon: boolean;
}

// §8.7 item 1 — buttons.primary.hoverEffect / .pressEffect. A pure resolver
// (same convention as card-hover.ts/product-badge.ts) so both real
// themeButtonBaseStyle() consumers (Hero CTA, Newsletter submit) derive
// identical class/icon-visibility decisions from one place, rather than
// re-deriving the enum→class mapping twice. Absent/'none' hoverEffect and
// falsy pressEffect both return "" — byte-identical to today's plain
// `bg-accent text-accent-foreground` button, since neither the .theme-btn-*
// classes nor the group/relative/overflow-hidden classes ever apply.
export function resolveButtonHoverClass(hoverEffect: ButtonHoverEffect | undefined, pressEffect: boolean | undefined): ButtonHoverClassResult {
  const classes: string[] = [];
  const showIcon = hoverEffect === "icon-nudge";
  if (hoverEffect === "sweep") classes.push("theme-btn-sweep", "relative", "overflow-hidden");
  else if (hoverEffect === "shine") classes.push("theme-btn-shine", "relative", "overflow-hidden");
  else if (hoverEffect === "border-fill") classes.push("theme-btn-border-fill");
  else if (showIcon) classes.push("group");
  if (pressEffect) classes.push("theme-btn-press");
  return { className: classes.join(" "), showIcon };
}

// Legacy Layout mode's Button fill (solid/outline — "ghost" is handled
// defensively even though the real ButtonFill schema only has these two
// values today, since the union is easy to extend later and costs nothing
// to handle now). Reads the raw --theme-btn-fill CSS var (a string, not a
// px/color value) rather than a JS prop, matching applyLegacyThemeOverrides'
// own choice to expose it that way. "solid" (or unset) returns {} — the
// element's own bg-accent/text-accent-foreground classes already render
// the solid look, no override needed.
export function resolveButtonFillStyle(fill: string | undefined): CSSProperties {
  if (fill === "outline") {
    return {
      background: "transparent",
      color: "var(--color-accent)",
      borderColor: "var(--color-accent)",
      borderWidth: "2px",
    };
  }
  if (fill === "ghost") {
    return {
      background: "transparent",
      color: "var(--color-accent)",
      borderColor: "transparent",
      borderWidth: "0px",
    };
  }
  return {};
}

// §8.13.C item 2 — the outline "secondary button" base, read from
// globalSettings.buttons.secondary (which had NO render consumer until now —
// see §9.3). Shape follows resolveButtonFillStyle('outline') (transparent
// bg, accent border+text) but reads the secondary category's own
// cornerRadius/borderThickness/case/font, and its text colour from the
// active scheme's secondaryButtonLabel (mapped to --color-secondary-button-label
// in shop-context.tsx's resolveSchemeCssVars, falling back to --color-accent).
// Only ever called when a consumer opts in (view_all_button style: 'button'),
// so a shop that never sets that is untouched.
export function resolveSecondaryButtonStyle(s: ButtonStyleSettings | undefined): CSSProperties {
  return {
    // No `background` here on purpose: an <a>/button has no background by
    // default (= the transparent outline look), and setting it inline would
    // beat .theme-btn-border-fill:hover's `background-color` (inline wins
    // over a stylesheet rule) — the fill effect would never show.
    color: "var(--color-secondary-button-label, var(--color-accent))",
    borderStyle: "solid",
    borderWidth: `${typeof s?.borderThickness === "number" ? s.borderThickness : 1}px`,
    borderColor: "var(--color-accent)",
    borderRadius: typeof s?.cornerRadius === "number" ? `${s.cornerRadius}px` : "var(--theme-radius, 8px)",
    textTransform: (s?.case === "uppercase" ? "uppercase" : "none") as CSSProperties["textTransform"],
    fontFamily: s?.font === "accent" ? "var(--theme-accent-font, inherit)" : "var(--theme-body-font, inherit)",
  };
}

export interface ButtonElementSettings {
  backgroundColor?: string;
  textColor?: string;
  borderRadius?: number;
  borderWidth?: number;
  borderColor?: string;
  paddingX?: number;
  paddingY?: number;
  fontSize?: number;
  fullWidth?: boolean;
}

export function resolveButtonElementStyle(settings: Record<string, unknown>): CSSProperties {
  const s = settings as ButtonElementSettings;
  const style: CSSProperties = {};
  if (typeof s.backgroundColor === "string") style.background = s.backgroundColor;
  if (typeof s.textColor === "string") style.color = s.textColor;
  if (typeof s.borderRadius === "number") style.borderRadius = `${s.borderRadius}px`;
  if (typeof s.borderWidth === "number") {
    style.borderWidth = `${s.borderWidth}px`;
    style.borderStyle = "solid";
    style.borderColor = typeof s.borderColor === "string" ? s.borderColor : "transparent";
  }
  if (typeof s.paddingX === "number") {
    style.paddingInlineStart = `${s.paddingX}px`;
    style.paddingInlineEnd = `${s.paddingX}px`;
  }
  if (typeof s.paddingY === "number") {
    style.paddingTop = `${s.paddingY}px`;
    style.paddingBottom = `${s.paddingY}px`;
  }
  if (typeof s.fontSize === "number") style.fontSize = `${s.fontSize}px`;
  if (s.fullWidth) {
    style.display = "block";
    style.width = "100%";
    style.textAlign = "center";
  }
  return style;
}

export interface ImageElementSettings {
  objectFit?: "cover" | "contain" | "fill";
  width?: number;
  borderRadius?: number;
}

export function resolveImageElementStyle(settings: Record<string, unknown>): CSSProperties {
  const s = settings as ImageElementSettings;
  const style: CSSProperties = {};
  if (s.objectFit) style.objectFit = s.objectFit;
  if (typeof s.width === "number") style.width = `${s.width}px`;
  if (typeof s.borderRadius === "number") style.borderRadius = `${s.borderRadius}px`;
  return style;
}

// A standalone Image block dropped into Header/Footer/Hero/Rich Text's own
// content area (storefront-v2 Phase 4B) — a responsive wrapper (max-width
// as a %, not image_text's fixed px) plus alignment, distinct from
// resolveImageElementStyle above (which stays image_text's own fixed-aspect
// concern and is unaffected by this).
export function resolveImageBlockWrapperStyle(settings: Record<string, unknown>): CSSProperties {
  const widthPercent = typeof settings.widthPercent === "number" ? settings.widthPercent : 100;
  const alignment = (settings.alignment as string) || "left";
  return {
    maxWidth: `${widthPercent}%`,
    marginInlineStart: alignment === "left" ? 0 : "auto",
    marginInlineEnd: alignment === "right" ? 0 : "auto",
  };
}

export interface NavElementSettings {
  fontSize?: number;
  color?: string;
  hoverColor?: string;
  fontWeight?: string;
  showOnMobile?: boolean;
}

// Nav's hover state can't be expressed as an inline style — callers pair
// this with the `.theme-nav-link:hover` rule in globals.css, which reads
// --theme-nav-hover-color off whatever ancestor sets it (see MenuBar.tsx).
export function resolveNavElementStyle(settings: Record<string, unknown>): CSSProperties {
  const s = settings as NavElementSettings;
  const style: CSSProperties & Record<string, string> = {};
  if (typeof s.fontSize === "number") style.fontSize = `${s.fontSize}px`;
  if (typeof s.color === "string") style.color = s.color;
  if (typeof s.fontWeight === "string") style.fontWeight = s.fontWeight;
  if (typeof s.hoverColor === "string") style["--theme-nav-hover-color"] = s.hoverColor;
  return style;
}

// Menu bar background (MenuBar.tsx's <nav>) is its own theme.config key,
// independent from the header's own background above it — falls back to
// the header's own color only when the header background is a plain solid
// (a gradient/image header has no single "color" to hand down, so the menu
// bar stays transparent there, same as before this key existed).
export function resolveMenuBarBackground(
  headerSettings: Record<string, unknown> | undefined,
): string | undefined {
  const menuBarBackground = headerSettings?.menuBarBackground;
  if (typeof menuBarBackground === "string" && menuBarBackground) return menuBarBackground;
  const headerBackground = headerSettings?.background as { type?: string; color?: string } | undefined;
  return headerBackground?.type === "solid" ? headerBackground.color : undefined;
}

// lucide-react's own default strokeWidth is 2 — "default" maps to that
// exact value so a shop that never touches Theme Settings > Icons renders
// pixel-identical to before this was wired up. A numeric SVG prop, not a
// CSS var — every icon-rendering component (ThemeDrivenHeader, SearchBar)
// reads globalSettings.icons.stroke directly via useShop() and calls this.
const ICON_STROKE_WIDTH: Record<string, number> = { thin: 1.25, default: 2, heavy: 2.75 };

export function resolveIconStrokeWidth(stroke: string | undefined): number {
  return ICON_STROKE_WIDTH[stroke ?? "default"] ?? 2;
}

export interface IconCornerProps {
  strokeLinecap: "round" | "butt";
  strokeLinejoin: "round" | "miter";
}

// §8.7 item 4 — globalSettings.icons.corners. Same mechanism/scope as
// resolveIconStrokeWidth above (a numeric/string SVG prop, not a CSS
// override): lucide's own compiled defaultAttributes already set
// strokeLinecap/strokeLinejoin to "round" for every icon, so unset/unknown
// returns that exact pair back explicitly — pixel-identical to before this
// setting existed, not an empty object. 'sharp' flips both to their
// non-rounded counterpart (strokeLinecap has no 'miter' option, strokeLinejoin
// has no 'butt' option — the two enums are distinct, this is the one pairing
// that reads as "sharp corners" on both line ends and joints together).
export function resolveIconCorners(corners: string | undefined): IconCornerProps {
  if (corners === "sharp") return { strokeLinecap: "butt", strokeLinejoin: "miter" };
  return { strokeLinecap: "round", strokeLinejoin: "round" };
}

export interface IconElementSettings {
  color?: string;
  size?: number;
}

// Per-element override for a single icon (search/cart/account) selected in
// preview — layered on top of the global stroke-width above, same
// "specific overrides general" pattern as every other resolve* function.
export function resolveIconElementStyle(settings: Record<string, unknown>): CSSProperties {
  const s = settings as IconElementSettings;
  const style: CSSProperties = {};
  if (typeof s.color === "string") style.color = s.color;
  if (typeof s.size === "number") {
    style.width = `${s.size}px`;
    style.height = `${s.size}px`;
  }
  return style;
}

// Theme Settings > Typography's 7 text presets (paragraph, h1-h6) — the CSS
// vars themselves have been set in shop-context.tsx's applyThemeConfigOverrides
// since this system shipped, but nothing ever read them (confirmed via grep:
// zero references outside that one file), so every one of these presets was
// a dead setting. Fallbacks match this app's pre-existing Tailwind defaults
// for each tag (text-4xl/3xl/2xl/xl/lg/base/sm, leading-normal) so a shop with
// no theme.config (or a preset field left at its seed default) renders
// pixel-identical to before this was wired up. A single non-responsive value,
// same simplification themeButtonBaseStyle's --theme-radius already makes —
// true per-breakpoint theme sizing isn't worth a media query here.
const TEXT_PRESET_FALLBACK_SIZE: Record<string, string> = {
  h1: "36px",
  h2: "30px",
  h3: "24px",
  h4: "20px",
  h5: "18px",
  h6: "16px",
  paragraph: "16px",
};

export type TextPresetKey = keyof typeof TEXT_PRESET_FALLBACK_SIZE;

export function themeTextPresetStyle(preset: TextPresetKey): CSSProperties {
  const style: CSSProperties = {
    fontSize: `var(--text-${preset}-size, ${TEXT_PRESET_FALLBACK_SIZE[preset]})`,
    lineHeight: `var(--text-${preset}-line-height, 1.4)`,
  };
  // Paragraph has no letterSpacing/case fields (ParagraphTextPreset is
  // size+lineHeight only, per the real Horizon schema) — shop-context.tsx
  // never sets --text-paragraph-letter-spacing/-transform, so referencing
  // them here would just be dead var() lookups.
  if (preset !== "paragraph") {
    style.letterSpacing = `var(--text-${preset}-letter-spacing, normal)`;
    style.textTransform = `var(--text-${preset}-transform, none)` as CSSProperties["textTransform"];
    style.fontFamily = `var(--text-${preset}-font, var(--theme-heading-font, inherit))`;
  }
  return style;
}

export interface PriceElementSettings {
  showCurrencyCode?: boolean;
  fontSize?: number;
  color?: string;
}

export function resolvePriceElementStyle(settings: Record<string, unknown>): CSSProperties {
  const s = settings as PriceElementSettings;
  const style: CSSProperties = {};
  if (typeof s.fontSize === "number") style.fontSize = `${s.fontSize}px`;
  if (typeof s.color === "string") style.color = s.color;
  return style;
}

export const FONT_WEIGHT_VALUE: Record<string, number> = { regular: 400, normal: 400, medium: 500, bold: 700 };

// globalSettings.productCards' product-name styling (storefront-v2 Phase
// 5A) — the base style for every product card's name, both the homepage
// Product Grid section and the standalone collection page (ProductCard.tsx,
// which has no per-instance theme block of its own to carry an override).
export function productCardNameStyle(productCards: { productNameFontSize: number; productNameFontWeight: string; productNameColor: string }): CSSProperties {
  return {
    fontSize: `${productCards.productNameFontSize}px`,
    fontWeight: FONT_WEIGHT_VALUE[productCards.productNameFontWeight] ?? 400,
    color: productCards.productNameColor || undefined,
  };
}
