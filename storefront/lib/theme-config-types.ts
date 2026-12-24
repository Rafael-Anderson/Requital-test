// Mirrors backend/src/themes/theme-config.types.ts and admin/lib/types.ts by
// hand — same no-shared-package convention as every other cross-app type in
// this codebase.
//
// REWORK NOTE: from-scratch replacement of the flat PR #31 shape
// (ThemeElement -> ThemeBlock, now recursive; GlobalThemeSettings expanded
// from 8 flat fields to 18 nested categories). See backend's own file for
// the full Shopify-research reasoning behind this shape.

export type ThemeSectionType =
  | "announcement_bar"
  | "hero"
  | "featured_collections"
  | "product_grid"
  | "testimonials"
  | "rich_text"
  | "image_text"
  | "newsletter"
  | "brands"
  // Tabbed product carousel — pill toggles swap the product set client-side
  // (theme-builder-expansion Phase 2). Mirrors backend
  // theme-config.types.ts. settings.tabs: { id, label, collectionId }[].
  | "product_tabs"
  // Trust / social-proof strip (Phase 6) — trust_item + rating_badge blocks.
  | "trust_bar";

export type ScrollAnimation = "none" | "fade-in" | "slide-up" | "slide-left" | "slide-right";
// Phase A (motion foundation) — section-entrance vocabulary extension; legacy
// ScrollAnimation values stay valid, these are additive. Mirrors
// backend/src/themes/theme-config.types.ts.
// Post-G0 batch — mirrors backend theme-config.types.ts.
export type SectionEntrance = ScrollAnimation | "scale-in" | "blur-in" | "mask-reveal" | "rotate-in";

// Phase B1 (design-token foundation) — mirrors backend theme-config.types.ts.
export type RadiusPreset = "sharp" | "subtle" | "rounded" | "soft" | "pill";
export interface RadiusSettings {
  preset?: RadiusPreset;
  applyToButtons?: boolean;
}
// Phase B2 — the density scale. Mirrors backend theme-config.types.ts.
export type DensityPreset = "compact" | "cozy" | "comfortable" | "spacious";
export interface DensitySettings {
  preset?: DensityPreset;
}
export type CardStyle =
  | "minimal"
  | "bordered"
  | "shadowed"
  | "elevated"
  | "outlined-hover"
  | "filled"
  | "polaroid"
  | "overlay";
export type ImageAspect = "square" | "portrait" | "landscape" | "tall";
export type TypographyPairing =
  | "modern-sans"
  | "editorial-serif"
  | "warm-humanist"
  | "grotesque"
  | "classic"
  | "bold-display"
  | "handwritten-accent";
export type TypeScale = "compact" | "default" | "spacious" | "dramatic";
export type SectionVisibility = "desktop" | "mobile" | "both";

// Phase A — the global motion model. Mirrors backend theme-config.types.ts's
// MotionSettings. OPTIONAL and inert when `intensity` is unset (the only true
// no-op — `intensity: 'standard'` is a deliberate near-today baseline, not
// byte-identical). Consumed by lib/motion.ts's resolveMotionCssVars +
// shop-context.tsx's applyMotionOverrides.
export interface MotionSettings {
  intensity?: "none" | "subtle" | "standard" | "expressive";
  speed?: number;
  easing?: "standard" | "gentle" | "snappy" | "overshoot" | "linear";
  scrollMotion?: boolean;
  hoverMotion?: boolean;
  smoothScroll?: boolean;
  scrollProgressBar?: boolean;
  snapSections?: boolean;
  decorativeParallax?: boolean;
  customCursor?: boolean;
}

// Phase A — per-section motion override on the free-form SectionSettings bag.
export interface SectionMotionSettings {
  entrance?: SectionEntrance;
  stagger?: boolean;
  animateOnce?: boolean;
  trigger?: "scroll" | "load";
}

export interface ThemeBlock {
  id: string;
  type: string;
  visible: boolean;
  order: number;
  settings: Record<string, unknown>;
  blocks?: ThemeBlock[];
}

export interface SectionSettings {
  typography?: Record<string, unknown>;
  spacing?: { top?: number; bottom?: number; left?: number; right?: number };
  background?: Record<string, unknown>;
  schemeId?: string;
  scrollAnimation?: ScrollAnimation;
  motion?: SectionMotionSettings;
  imageAspect?: ImageAspect;
  visibility?: SectionVisibility;
  // §8.7 item 5 — newsletter section only; on ⇒ a checkmark + message scale
  // in on successful signup instead of the plain instant text swap.
  successAnimation?: boolean;
  [key: string]: unknown;
}

export interface ThemeSection {
  id: string;
  type: ThemeSectionType;
  visible: boolean;
  order: number;
  settings: SectionSettings;
  blocks: ThemeBlock[];
}

// theme-builder-expansion Phase 3 (TBE1) — mirrors backend
// theme-config.types.ts's HeaderRow. Optional grouping over the flat
// blocks[]; `header.settings.rows` absent ⇒ ThemeDrivenHeader renders the
// pre-existing single 3-zone grid unchanged (see lib/header-rows.ts).
export interface HeaderRow {
  id: string;
  blockIds: string[];
  align?: "left" | "center" | "right" | "between" | "zones";
  background?: string;
}

// C1/C2 batch — mirrors backend theme-config.types.ts's MobileNavMode.
// `header.settings.mobileNav` absent/'scroll' ⇒ MenuBar.tsx's horizontal-
// scroll pill row, untouched. See components/MobileNav.tsx.
export type MobileNavMode = "scroll" | "drawer" | "bottom-bar" | "fullscreen";

// §8.7 item 2 — mirrors backend theme-config.types.ts's HeaderScrollBehavior.
export type HeaderScrollBehavior = "static" | "sticky" | "shrink" | "hide-on-scroll" | "reveal-on-hero";

// Phase 5 (TBE3) — persistent chrome announcement bar, at
// `header.settings.announcementBar`. Distinct from the homepage-body
// `announcement_bar` section (see AnnouncementBarSectionThemed). Absent /
// disabled ⇒ storefront falls back to the legacy shop.announcementBarEnabled
// bar. Mirrors backend theme-config.types.ts.
export interface AnnouncementBarConfig {
  enabled: boolean;
  messages: string[];
  scrolling?: boolean;
  speed?: "fast" | "medium" | "slow"; // rotation interval of a non-marquee bar
  // Marquee scroll speed in px/second (10..200). null / absent = 40.
  marqueeSpeed?: number | null;
  // Set by the Sections tab's Announcement bar panel: this config is then authoritative, so
  // Off hides the bar entirely instead of falling back to the legacy notification bar.
  managed?: boolean;
  dismissible?: boolean;
  background?: string;
  textColor?: string;
}

export interface HeaderFooterConfig {
  settings: Record<string, unknown>;
  blocks: ThemeBlock[];
}

// --- Theme Settings: 18 categories, matching Shopify Horizon's real
// settings_schema.json, with a deliberate Dawn-style multi-scheme color
// system layered in per the confirmed spec. ---

export interface LogoSettings {
  defaultLogoUrl?: string;
  inverseLogoUrl?: string;
  desktopHeight: number;
  mobileHeight: number;
  faviconUrl?: string;
}

export interface ColorScheme {
  id: string;
  name: string;
  background: string;
  backgroundGradient?: string;
  text: string;
  button: string;
  buttonLabel: string;
  secondaryButtonLabel: string;
  border?: string;
  shadow?: string;
}

export type TextLineHeight = "tight" | "normal" | "loose";
export type TextLetterSpacing = "tight" | "normal" | "wide";
export type TextCase = "default" | "uppercase";
export type FontRole = "heading" | "accent";

export interface ParagraphTextPreset {
  size: number;
  lineHeight: TextLineHeight;
}

export interface HeadingTextPreset {
  font: FontRole;
  size: number;
  lineHeight: TextLineHeight;
  letterSpacing: TextLetterSpacing;
  case: TextCase;
}

export interface TypographySettings {
  bodyFont: string;
  subheadingFont: string;
  headingFont: string;
  accentFont: string;
  paragraph: ParagraphTextPreset;
  h1: HeadingTextPreset;
  h2: HeadingTextPreset;
  h3: HeadingTextPreset;
  h4: HeadingTextPreset;
  h5: HeadingTextPreset;
  h6: HeadingTextPreset;
  // Phase B1 — optional.
  pairing?: TypographyPairing;
  scale?: TypeScale;
  baseFontSize?: 14 | 15 | 16 | 17;
}

export interface PageLayoutSettings {
  width: "narrow" | "normal" | "wide";
}

export interface AnimationSettings {
  pageTransition: boolean;
  productCardTransition: boolean;
  addToCart: boolean;
  // Post-G0 batch — mirrors backend theme-config.types.ts.
  cardHoverEffect: "none" | "zoom" | "rise" | "swap" | "desaturate" | "quick-add-slide" | "overlay" | "shadow" | "tilt";
  // Post-G0 batch — see backend theme-config.types.ts.
  imageLoad?: "none" | "fade";
  // §8.13.C item 16 — fly-to-cart. Optional opt-in; absent/"none" ⇒ no
  // add-to-cart animation. Fires only when `addToCart` (master switch) is
  // also true. See lib/fly-to-cart.tsx.
  addToCartStyle?: "none" | "fly";
}

export interface BadgeSettings {
  position: "top_right" | "top_left" | "bottom_right" | "bottom_left";
  cornerRadius: number;
  saleSchemeId: string;
  soldOutSchemeId: string;
  font: "body" | "accent";
  case: TextCase;
  // §8.13.C item 1 — optional shape variant; absent/"rectangle" ⇒ today's
  // cornerRadius-respecting chip, byte-identical.
  style?: "pill" | "rectangle" | "ribbon" | "tag" | "circle";
  // §8.13.C item 5 — optional; a one-shot pop on badge mount.
  entranceAnimation?: boolean;
  // Stakeholder #6 — all OPTIONAL, absent ⇒ today's behaviour. newLabel:
  // per-product "NEW" badge text (default "NEW"). saleLabel: discount badge
  // template, "{percent}" is substituted with the computed % (default
  // "-{percent}%"; a placeholder-free string is used verbatim). newSchemeId:
  // colour scheme for the NEW badge (falls back to saleSchemeId). ribbonColor:
  // solid hex for the "ribbon" shape only (default "#dc2626" red).
  newLabel?: string;
  saleLabel?: string;
  newSchemeId?: string;
  ribbonColor?: string;
}

// hoverEffect/pressEffect (§8.7 item 1) — OPTIONAL, mirrors backend
// theme-config.types.ts. Shared by .primary and .secondary even though only
// .primary renders anywhere today (Hero CTA, Newsletter submit).
export type ButtonHoverEffect = "none" | "sweep" | "shine" | "border-fill" | "icon-nudge";

export interface ButtonStyleSettings {
  borderThickness: number;
  cornerRadius: number;
  font: "body" | "accent";
  case: TextCase;
  hoverEffect?: ButtonHoverEffect;
  pressEffect?: boolean;
  // §8.13.C item 9 (buttons.primary only) — when true, the button
  // border-radius uses buttons.pillCornerRadius (default 9999) instead of
  // --theme-radius. Absent ⇒ today's radius. Names overlap slightly with
  // pillCornerRadius (that field holds the value, this gates its use) —
  // minor schema untidiness, not worth touching the existing field.
  pill?: boolean;
}

export interface ButtonSettings {
  primary: ButtonStyleSettings;
  secondary: ButtonStyleSettings;
  pillCornerRadius: number;
  // Shape and fill of every button in the shop. Absent (themes saved before 2027-01) means the
  // shop"s older Layout setting still decides: see storefront/lib/theme-shop.ts.
  shape?: "sharp" | "rounded" | "pill";
  fill?: "solid" | "outline";
}

export interface CartSettings {
  // The shopper can write a note in the cart. OPTIONAL, absent => off. Not `allowNote`:
  // that never did anything and is saved as true in older themes.
  orderNote?: boolean;
  allowNote: boolean;
  allowDiscounts: boolean;
  installments: boolean;
  acceleratedCheckout: boolean;
  emptyCartLink?: string;
  mediaBorderStyle: "none" | "solid";
  mediaCornerRadius: number;
  // §8.13.C item 13 — optional. `itemAnimation` fades a newly-added cart-drawer
  // row in; `subtotalAnimation` 'count' tweens the subtotal between values,
  // 'flash' highlights it on change. Absent ⇒ today's instant render.
  itemAnimation?: boolean;
  subtotalAnimation?: "none" | "flash" | "count";
  // Absent: the shop"s older Layout setting decides.
  layout?: "full_page" | "drawer";
}

export interface DrawerSettings {
  schemeId: string;
  bordersStyle: "none" | "solid";
  dropShadow: boolean;
  // §8.13.C item 13 — optional. The cart drawer's open transition. Absent /
  // 'slide' ⇒ today's translate-x slide.
  animation?: "slide" | "slide-fade" | "scale" | "none";
}

export interface IconSettings {
  stroke: "thin" | "default" | "heavy";
  // §8.7 item 4 — optional; absent renders identically to "rounded" (lucide's
  // own default stroke-linecap/linejoin). Only wired for header + search
  // icons, matching `stroke`'s existing scope.
  corners?: "rounded" | "sharp";
  // Absent: the shop"s older Layout setting decides.
  style?: "outline" | "solid";
}

export interface InputFieldSettings {
  borderThickness: number;
  cornerRadius: number;
  textPreset: string;
  // §8.13.C item 7 — the only assigned consumer of this category.
  // 'float-label' is built (newsletter input); 'border'/'glow' reserved,
  // unbuilt. Absent/'none' ⇒ today's plain input.
  focusAnimation?: "none" | "border" | "glow" | "float-label";
}

export interface PopoverSettings {
  schemeId: string;
  cornerRadius: number;
  borders: "none" | "solid";
  dropShadow: boolean;
}

export interface PriceSettings {
  currencyCode: {
    productPages: boolean;
    productCards: boolean;
    cartItems: boolean;
    cartTotal: boolean;
  };
  // Phase B1 — see backend theme-config.types.ts.
  salePriceColor?: string;
  salePriceStyle?: "color" | "strikethrough-only";
  // The product's "compare at" price, crossed out on its card. Unset ⇒ not shown, as before it existed.
  showCompareAt?: boolean;
}

export interface ProductCardSettings {
  quickAdd: boolean;
  mobileQuickAdd: boolean;
  quickAddBackground: string;
  quickAddText: string;
  showCarousel: boolean;
  productNameFontSize: number;
  productNameFontWeight: "regular" | "medium" | "bold";
  productNameColor: string;
  showProductDescriptions: boolean;
  // Optional (older published themes lack it) — gates the whole wishlist
  // feature: the heart on product cards, the account nav tile, and the
  // /account/wishlist page. See lib/wishlist.tsx's wishlistEnabled().
  showWishlist?: boolean;
  // Phase B1 — all optional. Unset ⇒ minimal / aspect-square / left /
  // comfortable.
  cardStyle?: CardStyle;
  imageAspect?: ImageAspect;
  textAlign?: "left" | "center";
  density?: "comfortable" | "compact";
  // §8.13.C item 4 — a one-shot animation on the wishlist heart when it's
  // toggled ON. Absent/"none" ⇒ today's plain colour swap. `pop`/`burst` are
  // built; `sweep` is reserved in the schema but not implemented yet.
  wishlistAnimation?: "none" | "pop" | "burst" | "sweep";
}

export interface CollectionPageSettings {
  textAboveProducts: string;
  textBelowProducts: string;
  fontFamily: string;
  fontSize: number;
  textColor: string;
  loadMoreStyle: "infinite" | "pagination";
  columns: 2 | 3 | 4 | 5 | 6;
  // Undefined = automatic (desktopColumns <= 2 ? 1 : 2).
  mobileColumns?: 1 | 2;
  // #13 — OPTIONAL, absent ⇒ false ⇒ no line. Shows an "Earliest Delivery:
  // Today / Tomorrow" line on each collection-page product card, resolved
  // from shop.sameDayCutoffTime in the shop's timezone.
  showDeliveryEstimate?: boolean;
  // Banner height in px (120 to 900), desktop and mobile. Absent = the long-standing
  // 220px, so a shop that never edits it renders exactly as before.
  bannerHeight?: number;
  bannerMobileHeight?: number;
  // Used only when the collection has NO banner image: the banner area is not rendered
  // at all and the page title (breadcrumb, heading, description) is a plain block with
  // this alignment and spacing (px, 0 to 200). Absent = start-aligned, 24px above, 16px below.
  noBannerTitleAlign?: "start" | "center" | "end";
  noBannerTitleSpacingTop?: number;
  noBannerTitleSpacingBottom?: number;
}

// Governs the PDP's stock/delivery/pickup status line — see backend
// theme-config.types.ts's matching interface for the full reasoning.
export interface ProductPageSettings {
  // Option values as colour circles or photos. OPTIONAL, absent => plain buttons.
  optionStyle?: "text" | "swatch";
  showStockIndicator: boolean;
  showDeliveryIndicator: boolean;
  showPickupIndicator: boolean;
  showBnplWidget: boolean;
  // #13 — OPTIONAL, absent ⇒ false ⇒ no line. The PDP counterpart of
  // collectionPage.showDeliveryEstimate.
  showEarliestDelivery?: boolean;
  inStockColor: string;
  lowStockColor: string;
  outOfStockColor: string;
  fulfillmentTextColor: string;
  // Absent: the shop"s older Layout setting decides.
  layout?: "gallery_left" | "gallery_top";
}

export interface SearchSettings {
  emptyStateCollectionId?: number;
  productCornerRadius: number;
  cardCornerRadius: number;
  titleCase: TextCase;
}

export interface SwatchSettings {
  variantImages: boolean;
  width: number;
  height: number;
  cornerRadius: number;
  borders: "none" | "solid";
  borderThickness: number;
  borderOpacity: number;
}

export interface VariantPickerSettings {
  borderThickness: number;
  cornerRadius: number;
  width: "fit" | "fill";
}

export interface CustomCssSettings {
  css: string;
}

// Phase 6 (TBE7) — persistent overlay elements. Mirrors backend
// theme-config.types.ts. OPTIONAL — older published themes lack the key, so
// every consumer guards with `?.`.
export type FloatingPosition = "bottom_right" | "bottom_left";
export interface FloatingCustomButton {
  id: string;
  label: string;
  url: string;
  iconUrl?: string;
  position?: FloatingPosition;
}
export interface FloatingElementsSettings {
  whatsapp: { enabled: boolean; position?: FloatingPosition };
  customButtons: FloatingCustomButton[];
  // C1/C2 batch — closes out floatingElements.backToTop from Phase F.
  // Consumed by components/BackToTopButton.tsx.
  backToTop?: { enabled?: boolean };
}

export interface GlobalThemeSettings {
  logo: LogoSettings;
  colorSchemes: ColorScheme[];
  typography: TypographySettings;
  pageLayout: PageLayoutSettings;
  radius?: RadiusSettings;
  density?: DensitySettings;
  animations: AnimationSettings;
  motion?: MotionSettings;
  badges: BadgeSettings;
  buttons: ButtonSettings;
  cart: CartSettings;
  drawers: DrawerSettings;
  icons: IconSettings;
  inputFields: InputFieldSettings;
  popovers: PopoverSettings;
  prices: PriceSettings;
  productCards: ProductCardSettings;
  search: SearchSettings;
  swatches: SwatchSettings;
  variantPickers: VariantPickerSettings;
  customCss: CustomCssSettings;
  collectionPage: CollectionPageSettings;
  productPage: ProductPageSettings;
  floatingElements?: FloatingElementsSettings;
}

export interface ThemeConfig {
  globalSettings: GlobalThemeSettings;
  header: HeaderFooterConfig;
  footer: HeaderFooterConfig;
  sections: ThemeSection[];
}
