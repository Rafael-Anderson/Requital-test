import type { ThemeConfig, ThemeSectionType } from './theme-config.types';

// The reorderable homepage-body section catalog (see AddSectionModal in the
// admin editor). Header/Footer are separate global-chrome slots on
// ThemeConfig, not members of this list — see theme-config.types.ts's own
// comment.
export const SECTION_TYPES: ThemeSectionType[] = [
  'announcement_bar',
  'hero',
  'featured_collections',
  'product_grid',
  'testimonials',
  'rich_text',
  'image_text',
  'newsletter',
  'brands',
  'product_tabs',
  'trust_bar',
];

export const SECTION_TYPE_LABELS: Record<ThemeSectionType, string> = {
  announcement_bar: 'Announcement Bar',
  hero: 'Hero',
  featured_collections: 'Featured Collections',
  product_grid: 'Product Grid',
  testimonials: 'Testimonials',
  rich_text: 'Rich Text',
  image_text: 'Image + Text',
  newsletter: 'Newsletter Signup',
  brands: 'Brands',
  product_tabs: 'Tabbed Products',
  trust_bar: 'Trust Bar',
};

export type BlockContainer = ThemeSectionType | 'header' | 'footer';

// Human labels for every block/sub-block type this catalog defines — used
// by the admin tree UI and the "+ Add block" picker.
export const BLOCK_TYPE_LABELS: Record<string, string> = {
  logo: 'Logo',
  nav_menu: 'Menu',
  search_icon: 'Search',
  cart_icon: 'Cart',
  account_icon: 'Account',
  header_text: 'Header Text',
  // theme-builder-expansion Phase 3 — header utility blocks. Placed into a
  // header row via header.settings.rows[]; with no rows they render inline in
  // the default single-row header, same as any other header block.
  contact_bar_item: 'Contact item',
  social_row: 'Social links',
  language_switcher: 'Language (coming soon)',
  trust_item: 'Trust item',
  rating_badge: 'Rating badge',
  footer_column: 'Column',
  footer_social: 'Social Links',
  footer_copyright: 'Copyright',
  announcement: 'Announcement',
  heading: 'Heading',
  subheading: 'Subheading',
  cta: 'CTA Button',
  collection_header: 'Header',
  collection_title: 'Collection title',
  view_all_button: 'View all button',
  product_card: 'Product card',
  product_media: 'Media',
  product_title: 'Product title',
  product_price: 'Price',
  // §8.13.C item 18 — optional card metadata sub-blocks (opt-in; a
  // product_card without them renders exactly as before).
  product_vendor: 'Vendor',
  product_stock: 'Stock status',
  testimonial: 'Testimonial',
  text: 'Text',
  image: 'Image',
  email_form: 'Email form',
};

// Which block types can be added via "+ Add block" at each container's top
// level. Sub-block types (e.g. collection_title, product_media) are added
// inside their own parent block, not directly here — see
// CHILD_BLOCK_TYPES below.
export const BLOCK_TYPES: Record<BlockContainer, string[]> = {
  // 'image' added to header/footer/hero/rich_text (storefront-v2 Phase
  // 4B) — same block type image_text's own image half already used, just
  // usable standalone now too. See ImageElementSettings' widthPercent/
  // alignment fields (added alongside its pre-existing objectFit/width-px/
  // borderRadius, which stay image_text's own concern) and each section's
  // own 'image' case in renderBlock/content-area rendering. 'header_text'
  // (fix/header-text-and-dnd) is a separate, unrelated addition — a plain
  // text block for the header bar, next to the logo.
  header: [
    'logo',
    'nav_menu',
    'search_icon',
    'cart_icon',
    'account_icon',
    'header_text',
    'image',
    'contact_bar_item',
    'social_row',
    'language_switcher',
  ],
  footer: ['footer_column', 'footer_social', 'footer_copyright', 'image'],
  announcement_bar: ['announcement'],
  hero: ['heading', 'subheading', 'cta', 'image'],
  featured_collections: ['collection_header', 'product_card'],
  product_grid: ['product_card'],
  // 'heading' added alongside the testimonial rating/photo fields — mirrors
  // Featured Collections' collection_header pattern (an optional intro
  // heading), rather than repurposing a testimonial block for it.
  testimonials: ['heading', 'testimonial'],
  rich_text: ['text', 'image'],
  image_text: ['image', 'text'],
  newsletter: ['heading', 'text', 'email_form'],
  // Settings-only (heading / which brands / logos-per-row) — no blocks.
  brands: [],
  // Settings-only (the tabs array + shared card settings) — no blocks.
  product_tabs: [],
  // Optional intro heading + repeatable trust items + one rating badge.
  trust_bar: ['heading', 'trust_item', 'rating_badge'],
};

// Which sub-block types can be added inside a given block type — a block
// type absent here is a leaf (no nested "+ Add block").
export const CHILD_BLOCK_TYPES: Record<string, string[]> = {
  collection_header: ['collection_title', 'view_all_button'],
  product_card: ['product_media', 'product_title', 'product_price', 'product_vendor', 'product_stock'],
};

// Depth cap for the recursive block tree (section -> block -> sub-block),
// enforced in theme-config.validation.ts. Real Shopify allows 8 levels for
// app-extensible theme blocks; our fixed, non-app-extensible catalog only
// ever needs 2 (block -> sub-block), so 4 leaves real headroom without
// inviting pathological nesting.
export const MAX_BLOCK_DEPTH = 4;

const SCHEME_LIGHT_ID = 'scheme-1';
const SCHEME_DARK_ID = 'scheme-2';

// Starting point for a brand-new theme (POST /themes with no
// duplicateFromId) — a sensible, minimal homepage with realistic defaults
// across all 18 Theme Settings categories, rather than an empty canvas.
// Header/Footer/section block defaults reproduce PR #31's original fixed
// layout exactly (same order: logo left, search/cart/account right for
// Header; heading/subheading/cta for Hero) so an untouched new theme looks
// identical to before this rework.
export const DEFAULT_THEME_CONFIG: ThemeConfig = {
  globalSettings: {
    logo: {
      desktopHeight: 32,
      mobileHeight: 24,
    },
    colorSchemes: [
      {
        id: SCHEME_LIGHT_ID,
        name: 'Scheme 1',
        background: '#ffffff',
        text: '#18181b',
        button: '#069494',
        buttonLabel: '#ffffff',
        secondaryButtonLabel: '#069494',
      },
      {
        id: SCHEME_DARK_ID,
        name: 'Scheme 2',
        background: '#18181b',
        text: '#ffffff',
        button: '#2dd4bf',
        buttonLabel: '#18181b',
        secondaryButtonLabel: '#2dd4bf',
      },
    ],
    typography: {
      bodyFont: 'Inter',
      subheadingFont: 'Inter',
      headingFont: 'Inter',
      accentFont: 'Inter',
      paragraph: { size: 15, lineHeight: 'normal' },
      h1: { font: 'heading', size: 48, lineHeight: 'tight', letterSpacing: 'normal', case: 'default' },
      h2: { font: 'heading', size: 36, lineHeight: 'tight', letterSpacing: 'normal', case: 'default' },
      h3: { font: 'heading', size: 28, lineHeight: 'normal', letterSpacing: 'normal', case: 'default' },
      h4: { font: 'heading', size: 22, lineHeight: 'normal', letterSpacing: 'normal', case: 'default' },
      h5: { font: 'heading', size: 18, lineHeight: 'normal', letterSpacing: 'normal', case: 'default' },
      h6: { font: 'heading', size: 16, lineHeight: 'normal', letterSpacing: 'normal', case: 'default' },
    },
    pageLayout: { width: 'normal' },
    // Phase B1 — inert default. `resolveRadiusCssVars` no-ops on `{}` (no
    // `preset`), so every `var(--radius-*, <literal>)` resolves to the exact
    // pre-B1 Tailwind value. `deepMergeDefaults` backfills `{}` into older
    // themes harmlessly.
    radius: {},
    // Phase B2 — inert default, same shape/reasoning as `radius` above.
    // `resolveDensityCssVars` no-ops on `{}`; every `.theme-section-py` /
    // `.theme-grid-gap` / `.theme-heading-gap` class falls back to its pre-B2
    // Tailwind literal.
    density: {},
    animations: {
      pageTransition: false,
      productCardTransition: true,
      addToCart: true,
      cardHoverEffect: 'zoom',
    },
    // Phase A — inert default. `applyMotionOverrides` no-ops on an empty
    // object (no `intensity`), so every `var(--motion-*, <literal>)` in the
    // storefront resolves to its literal fallback. `deepMergeDefaults`
    // backfills `{}` into pre-existing themes harmlessly.
    motion: {},
    badges: {
      position: 'top_right',
      cornerRadius: 4,
      saleSchemeId: SCHEME_LIGHT_ID,
      soldOutSchemeId: SCHEME_LIGHT_ID,
      font: 'body',
      case: 'uppercase',
    },
    buttons: {
      primary: { borderThickness: 0, cornerRadius: 8, font: 'body', case: 'default' },
      secondary: { borderThickness: 1, cornerRadius: 8, font: 'body', case: 'default' },
      pillCornerRadius: 9999,
    },
    cart: {
      allowNote: true,
      allowDiscounts: true,
      installments: false,
      acceleratedCheckout: true,
      mediaBorderStyle: 'none',
      mediaCornerRadius: 8,
    },
    drawers: {
      schemeId: SCHEME_LIGHT_ID,
      bordersStyle: 'none',
      dropShadow: true,
    },
    icons: { stroke: 'default' },
    inputFields: {
      borderThickness: 1,
      cornerRadius: 8,
      textPreset: 'paragraph',
    },
    popovers: {
      schemeId: SCHEME_LIGHT_ID,
      cornerRadius: 8,
      borders: 'solid',
      dropShadow: true,
    },
    prices: {
      currencyCode: {
        productPages: true,
        productCards: true,
        cartItems: true,
        cartTotal: true,
      },
      showCompareAt: true,
    },
    productCards: {
      quickAdd: true,
      mobileQuickAdd: false,
      quickAddBackground: '#ffffff',
      quickAddText: '#18181b',
      showCarousel: true,
      productNameFontSize: 14,
      productNameFontWeight: 'regular',
      productNameColor: '#1B1F1E',
      showProductDescriptions: false,
      showWishlist: false,
    },
    search: {
      productCornerRadius: 8,
      cardCornerRadius: 8,
      titleCase: 'default',
    },
    swatches: {
      variantImages: false,
      width: 24,
      height: 24,
      cornerRadius: 9999,
      borders: 'solid',
      borderThickness: 1,
      borderOpacity: 20,
    },
    variantPickers: {
      borderThickness: 1,
      cornerRadius: 8,
      width: 'fit',
    },
    customCss: { css: '' },
    collectionPage: {
      textAboveProducts: '',
      textBelowProducts: '',
      fontFamily: '',
      fontSize: 15,
      textColor: '',
      loadMoreStyle: 'infinite',
      columns: 3,
    },
    productPage: {
      showStockIndicator: true,
      showDeliveryIndicator: true,
      showPickupIndicator: true,
      showBnplWidget: true,
      inStockColor: '#15803d',
      lowStockColor: '#d97706',
      outOfStockColor: '#dc2626',
      fulfillmentTextColor: '#71717a',
    },
    // Phase 6 — no-op default (WhatsApp floating button still falls back to
    // the legacy shop.whatsappFloatingButtonEnabled when disabled here).
    floatingElements: {
      whatsapp: { enabled: false, position: 'bottom_right' },
      customButtons: [],
    },
  },
  header: {
    settings: { sticky: false, transparentOnHero: false },
    blocks: [
      { id: 'hdr-logo', type: 'logo', visible: true, order: 0, settings: { zone: 'left' } },
      { id: 'hdr-nav-menu', type: 'nav_menu', visible: true, order: 1, settings: {} },
      { id: 'hdr-search', type: 'search_icon', visible: true, order: 2, settings: { zone: 'right' } },
      { id: 'hdr-cart', type: 'cart_icon', visible: true, order: 3, settings: { zone: 'right' } },
      { id: 'hdr-account', type: 'account_icon', visible: true, order: 4, settings: { zone: 'right' } },
    ],
  },
  footer: {
    settings: {},
    blocks: [
      { id: 'ftr-copyright', type: 'footer_copyright', visible: true, order: 0, settings: {} },
    ],
  },
  sections: [
    {
      id: 'sec-announcement-bar',
      type: 'announcement_bar',
      visible: false,
      order: 0,
      settings: { scrollAnimation: 'none', visibility: 'both' },
      blocks: [
        { id: 'blk-announcement', type: 'announcement', visible: true, order: 0, settings: { text: '' } },
      ],
    },
    {
      id: 'sec-hero',
      type: 'hero',
      visible: true,
      order: 1,
      settings: {
        contentPosition: 'center-center',
        height: 'medium',
        artwork: 'petals',
        textTone: 'light',
        overlay: 35,
        scrollAnimation: 'none',
        visibility: 'both',
      },
      blocks: [
        { id: 'blk-heading', type: 'heading', visible: true, order: 0, settings: { text: 'Welcome to our store' } },
        { id: 'blk-subheading', type: 'subheading', visible: true, order: 1, settings: { text: '' } },
        { id: 'blk-cta', type: 'cta', visible: true, order: 2, settings: { label: 'Shop now' } },
      ],
    },
    {
      id: 'sec-featured-collections',
      type: 'featured_collections',
      visible: true,
      order: 2,
      settings: { scrollAnimation: 'fade-in', visibility: 'both' },
      blocks: [
        {
          id: 'blk-collection-header',
          type: 'collection_header',
          visible: true,
          order: 0,
          settings: {},
          blocks: [
            { id: 'blk-collection-title', type: 'collection_title', visible: true, order: 0, settings: {} },
            { id: 'blk-view-all', type: 'view_all_button', visible: true, order: 1, settings: { label: 'View all' } },
          ],
        },
      ],
    },
    {
      id: 'sec-product-grid',
      type: 'product_grid',
      visible: true,
      order: 3,
      settings: {
        columns: 3,
        cardStyle: 'minimal',
        scrollAnimation: 'fade-in',
        visibility: 'both',
      },
      blocks: [
        {
          id: 'blk-product-card',
          type: 'product_card',
          visible: true,
          order: 0,
          settings: {},
          blocks: [
            { id: 'blk-product-media', type: 'product_media', visible: true, order: 0, settings: {} },
            { id: 'blk-product-title', type: 'product_title', visible: true, order: 1, settings: {} },
            { id: 'blk-product-price', type: 'product_price', visible: true, order: 2, settings: {} },
          ],
        },
      ],
    },
  ],
};

// Banner height (px) a merchant may set on the collection page banner and on a Hero
// section. Mirrored in storefront/lib/banner-height.ts and admin/lib/banner-height.ts.
export const BANNER_HEIGHT_MIN = 120;
export const BANNER_HEIGHT_MAX = 900;
export const BANNER_TITLE_SPACING_MAX = 200;

// Announcement-bar marquee speed, in pixels per second. Absent / null = the default
// (MARQUEE_SPEED_DEFAULT). Mirrored by hand in storefront/lib/marquee.ts and
// admin/lib/marquee-speed.ts: change all three together.
export const MARQUEE_SPEED_MIN = 10;
export const MARQUEE_SPEED_MAX = 200;
export const MARQUEE_SPEED_DEFAULT = 40;
