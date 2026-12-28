"use client";

import { useEffect, useState, type ReactNode, type CSSProperties } from "react";
import Link from "next/link";
import { useShop } from "@/lib/shop-context";
import { useCart } from "@/lib/cart";
import { useFlyToCart } from "@/lib/fly-to-cart";
import { listProducts, listCollections } from "@/lib/api";
import { useHomeSeed } from "@/lib/home-seed";
import { productGridKey, productGridQuery } from "@/lib/home-section-queries";
import { editableAttrs } from "@/lib/editable-attrs";
import { sanitizeDescriptionHtml } from "@/lib/sanitize-html";
import { resolveTextElementStyle, resolvePriceElementStyle, resolveButtonFillStyle, resolveButtonHoverClass, resolveSecondaryButtonStyle, themeTextPresetStyle, productCardNameStyle } from "@/lib/theme-element-style";
import { ArrowRight, Package } from "lucide-react";
import PreviewEmpty from "./PreviewEmpty";
import { useProductCardImageIndex } from "@/lib/use-product-card-image-index";
import { compareAtPrices, computeAutoDiscountedPrice } from "@/lib/auto-discounts";
import { resolveCardBadges, type ResolvedProductBadge } from "@/lib/product-badge";
import { stockLabel } from "@/lib/stock-label";
import { cardDensity, cardTextAlignClass, resolveCardAspectClass, resolveCardStyleClass } from "@/lib/product-card-style";
import CurrencySymbol from "@/components/CurrencySymbol";
import WishlistButton from "@/components/WishlistButton";
import type { Collection, CardProduct } from "@/lib/types";
import type { SectionSettings, ThemeBlock } from "@/lib/theme-config-types";
import StoreImage from "@/components/StoreImage";
import { formatPriceAmount } from "@/lib/currency";
import { useT, useLanguage } from "@/lib/i18n";

// Split into a mobile piece (overridable via settings.mobileColumns, see
// mobileColumnsFor()) and a tablet/desktop piece - Tailwind classes must be
// literal strings for the JIT scanner, not template-interpolated.
const MOBILE_COLS_CLASS: Record<1 | 2, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
};
const DESKTOP_COLS_CLASS: Record<number, string> = {
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-3",
  4: "sm:grid-cols-4",
  5: "sm:grid-cols-5",
  6: "sm:grid-cols-6",
};

function mobileColumnsFor(desktopColumns: number, explicit: unknown): 1 | 2 {
  if (explicit === 1 || explicit === 2) return explicit;
  return desktopColumns <= 2 ? 1 : 2;
}

// Phase B1 — card style / aspect / density / align now come from
// lib/product-card-style.ts (shared with the standalone ProductCard.tsx).
// `bordered`/`shadowed` keep their exact class set (radius via .theme-round-md
// = the old `rounded-lg`), plus 5 new styles.

// Homepage teaser, not the full catalog — collection/product browsing
// already has its own real pages (see /[shop]/collections/[slug]). The
// merchant-configurable "Number of products" setting (settings.productLimit)
// overrides this default; it stays as the fallback for sections saved
// before that control existed.

// No per-instance theme block backs the quick-add button — it's governed
// entirely by globalSettings.productCards (quickAdd/quickAddBackground/
// quickAddText/mobileQuickAdd), a Theme Settings category, not a block in
// any section's tree. PRODUCT_CARDS_SENTINEL_ID gives it something to
// carry as data-requital-id anyway: PreviewFrame.tsx's message handler
// special-cases this exact id to jump the editor straight to the Product
// cards category (same "Edit scheme" jump-link pattern SchemePicker.tsx
// already uses) instead of trying — and failing — to resolve it as a
// block selection.
export const PRODUCT_CARDS_SENTINEL_ID = "__product-cards__";

function QuickAddButton({
  product,
  price,
  outletId,
  className,
  style,
  background,
  color,
  fill,
  label,
  previewMode,
  tagProps,
}: {
  product: CardProduct;
  // The price the card is DISPLAYING, auto-discount already applied - not
  // product.price. The server charges the auto-discounted price
  // (ProductsService.resolveOrderItems), so adding the catalog price here
  // quotes a cart total that the order will not match. Computed once in the
  // card's own scope and passed down rather than recomputed, so the number on
  // the card and the number in the cart cannot drift apart.
  price: number;
  outletId: number | undefined;
  className: string;
  style?: CSSProperties;
  background?: string;
  color?: string;
  fill?: string;
  label: string;
  previewMode: boolean;
  tagProps: ReturnType<typeof editableAttrs>;
}) {
  const t = useT();
  const { addItem } = useCart();
  const { flyToCart } = useFlyToCart();
  if (outletId === undefined || product.hasVariants || product.isGiftCard) return null;
  return (
    <button
      type="button"
      {...tagProps}
      onClick={(e) => {
        // Never navigate (the card link sits underneath), in every mode.
        e.preventDefault();
        // Selection-only in preview — deliberately does NOT stopPropagation
        // here (unlike the real-mode path below): the click must keep
        // bubbling to PreviewInteraction.tsx's document-level listener so
        // single-clicking this button selects it like every other tagged
        // element, rather than performing the real add-to-cart action a
        // "cart action" must never do inside the builder's preview.
        if (previewMode) return;
        e.stopPropagation();
        addItem(
          {
            productId: product.id,
            name: product.name,
            price,
            thumbnail: product.thumbnail,
            maxStock: product.stockQuantity,
            taxRate: product.taxRate,
          },
          1,
          outletId,
        );
        // §8.13.C item 16 — decorative only; no-ops unless the theme opts in.
        flyToCart(e.currentTarget.closest(".theme-product-card")?.querySelector<HTMLElement>(".theme-product-image") ?? null);
      }}
      style={{ ...resolveButtonFillStyle(fill), background, color, ...style }}
      className={`${className} z-[2]`}
      aria-label={t("Add {name} to cart", { name: product.name })}
    >
      {label}
    </button>
  );
}

// Post-G0 batch — 'quick-add-slide' card hover effect: the desktop quick-add
// button slides up + fades in instead of instantly toggling display. Kept as
// a separate className (not layered onto the default) since display:none/flex
// can't be transitioned — every other effect keeps the exact pre-existing
// `hidden sm:group-hover:flex` markup, byte-identical.
// The desktop quick-add is revealed on hover AND on keyboard focus. The default variant used to be
// `hidden sm:group-hover:flex` (display: none until the pointer is over the card), which a keyboard user can
// never focus; the slide variant could take focus but stayed at opacity-0 while focused (an invisible,
// focused button). Both now fade in with the card's hover or with focus anywhere inside the card.
export const QUICK_ADD_DEFAULT_CLASS =
  "theme-quick-add-anim hidden sm:flex absolute bottom-2 end-2 items-center justify-center px-3 h-8 text-xs font-medium rounded-full shadow opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto";
export const QUICK_ADD_SLIDE_CLASS =
  "hidden sm:flex absolute bottom-2 end-2 items-center justify-center px-3 h-8 text-xs font-medium rounded-full shadow opacity-0 translate-y-2 pointer-events-none transition-all group-hover:opacity-100 group-hover:translate-y-0 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:translate-y-0 group-focus-within:pointer-events-auto";

// One product tile — its own component (not inline in the outer .map())
// because useProductCardImageIndex is a hook and needs one instance per
// card, not one shared across the whole grid.
function GridProductCard({
  product,
  index,
  cardStyle,
  cardStyleKey,
  aspectClass,
  nameMargin,
  alignClass,
  shopBasePath,
  showMedia,
  showTitle,
  showPrice,
  showVendor,
  showStock,
  showCurrencyCode,
  shopCurrency,
  titleBlock,
  priceBlock,
  discounted,
  previewMode,
  sectionId,
  cardHoverEffect,
  imageLoad,
  showCarousel,
  desktopQuickAdd,
  mobileQuickAdd,
  nameStyle,
  badge,
  secondaryBadge,
  salePriceStyle,
  showCompareAt,
}: {
  product: CardProduct;
  // Post-G0 batch — this card's position in the grid, for the stagger
  // --i custom property (theme-stagger-child, see globals.css).
  index: number;
  cardStyle: string;
  // Phase B1 — the raw style key (for the `overlay` render branch) + the
  // resolved image-aspect / name-margin / text-align classes.
  cardStyleKey: string;
  aspectClass: string;
  nameMargin: string;
  alignClass: string;
  shopBasePath: string;
  showMedia: boolean;
  showTitle: boolean;
  showPrice: boolean;
  // §8.13.C item 18 — opt-in card metadata sub-blocks (product_vendor /
  // product_stock). Absent ⇒ false ⇒ nothing renders, card byte-identical.
  showVendor: boolean;
  showStock: boolean;
  showCurrencyCode: boolean;
  // globalSettings.badges — resolved in the parent (this component has no
  // useShop()). `badge` is the primary (sold-out / discount / NEW);
  // `secondaryBadge` is the small NEW chip shown alongside a discount.
  // Both null for an un-themed shop or when nothing applies.
  badge: ResolvedProductBadge | null;
  secondaryBadge: ResolvedProductBadge | null;
  salePriceStyle: string | undefined;
  showCompareAt: boolean;
  // Bug 7 fix: holds the raw currency CODE (e.g. "AED") now, not a
  // pre-computed text symbol - rendered via <CurrencySymbol /> below so
  // AED gets the real glyph instead of being stuck as plain text.
  shopCurrency: string | undefined;
  titleBlock: ThemeBlock | undefined;
  priceBlock: ThemeBlock | undefined;
  // The best matching auto-discount for this product, or null. Computed once
  // in the grid's own scope and shared with QuickAddButton, so the price on
  // the card, the percentage on the badge and the price added to the cart are
  // all the same arithmetic. This card used to render product.price while
  // showing a -25% badge next to it.
  discounted: ReturnType<typeof computeAutoDiscountedPrice>;
  previewMode: boolean;
  sectionId: string;
  cardHoverEffect: string | undefined;
  imageLoad: string | undefined;
  showCarousel: boolean;
  desktopQuickAdd: ReactNode;
  mobileQuickAdd: ReactNode;
  nameStyle: CSSProperties;
}) {
  const t = useT();
  const language = useLanguage();
  const images = product.images.length > 0 ? product.images.map((i) => i.url) : [product.thumbnail];
  // Post-G0 batch — see ProductCard.tsx's identical comment.
  const imageLoadFade = imageLoad === "fade";
  const { activeIndex, handlers } = useProductCardImageIndex(images.length, {
    cycle: showCarousel,
    swapOnHover: cardHoverEffect === "swap",
  });
  const reduced = discounted ?? (showCompareAt ? compareAtPrices(product) : null);
  const isOverlay = cardStyleKey === "overlay";
  const currencyPrefix =
    showCurrencyCode && shopCurrency ? (
      <>
        <CurrencySymbol code={shopCurrency} />{" "}
      </>
    ) : null;
  // The symbol stands to the left of the number in Arabic too.
  const priceOf = (amount: string | number) => {
    const text = (
      <>
        {currencyPrefix}
        {formatPriceAmount(amount, shopCurrency)}
      </>
    );
    return language === "ar" ? <bdi dir="ltr">{text}</bdi> : text;
  };

  const titleEl = showTitle ? (
    <p
      className={`${isOverlay ? "truncate text-white" : `${nameMargin} truncate`} ${alignClass}`}
      title={product.name}
      {...(titleBlock ? editableAttrs(previewMode, { id: titleBlock.id, sectionId, type: "product_title" }) : {})}
      style={{ ...(isOverlay ? {} : nameStyle), ...(titleBlock ? resolveTextElementStyle(titleBlock.settings) : {}) }}
    >
      {product.name}
    </p>
  ) : null;

  const priceEl = showPrice ? (
    <p
      className={`${isOverlay ? "text-sm font-semibold text-white/90" : "mt-1 text-sm font-semibold"} ${alignClass}`}
      {...(priceBlock ? editableAttrs(previewMode, { id: priceBlock.id, sectionId, type: "product_price" }) : {})}
      style={priceBlock ? resolvePriceElementStyle(priceBlock.settings) : undefined}
    >
      {reduced ? (
        <>
          <span className="line-through text-price-main font-normal me-1.5">
            {priceOf(reduced.originalPrice)}
          </span>
          <span className={salePriceStyle === "strikethrough-only" ? undefined : "text-sale-price"}>
            {priceOf(reduced.discountedPrice)}
          </span>
        </>
      ) : (
        <>
          {priceOf(product.price)}
        </>
      )}
    </p>
  ) : null;

  // §8.13.C item 18 — vendor (brand) sits above the title; stock status below
  // the price. Both only render when the sub-block is present AND there's
  // real data (a brand / a non-null stock).
  const vendorEl =
    showVendor && product.brand?.name ? (
      <p className={`text-xs text-price-main truncate ${isOverlay ? "text-white/80" : ""} ${alignClass}`}>{product.brand.name}</p>
    ) : null;
  const stockInfo = showStock ? stockLabel(product.stockQuantity, t) : null;
  const stockEl = stockInfo ? (
    <p
      className={`mt-1 text-xs font-medium ${alignClass} ${
        stockInfo.tone === "out" ? "text-sale-price" : stockInfo.tone === "low" ? "text-amber-600" : "text-emerald-600"
      }`}
    >
      {stockInfo.text}
    </p>
  ) : null;

  // The card is a <div> with one full-card link under its buttons, not one big
  // <a>: the quick-add and wishlist <button>s used to sit inside the link, which
  // is invalid HTML (interactive content inside <a>) and makes them unreachable
  // as buttons for assistive technology. The link carries the product name. In
  // the builder preview there is no link (clicks there select parts of the card).
  return (
    <div
      className={`theme-product-card block group relative transition-all theme-stagger-child ${cardStyle}`}
      style={{ transitionDuration: "var(--theme-card-hover-transition-duration, 300ms)", "--i": index } as CSSProperties}
      {...handlers}
    >
      {!previewMode && (
        <Link
          href={`${shopBasePath}/products/${product.slug}`}
          aria-label={product.name}
          className="absolute inset-0 z-[1] rounded-[inherit]"
          data-product-card-link
        />
      )}
      {showMedia && (
        <div className={`${aspectClass} overflow-hidden bg-black/5 relative`} style={{ borderRadius: "var(--theme-radius, 8px)" }}>
          {images.map((url, i) => (
            <StoreImage sizes="(min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw" maxWidth={600}
              key={url}
              src={url}
              alt={product.name}
              fadeIn={imageLoadFade}
              className="theme-product-image absolute inset-0 w-full h-full object-cover transition-opacity"
              style={{
                opacity: i === activeIndex ? 1 : 0,
                // Phase A — crossfade duration from the motion token (150ms
                // fallback = today).
                transitionDuration:
                  i === activeIndex
                    ? "var(--motion-duration-fast, 150ms)"
                    : "0ms, var(--theme-card-hover-transition-duration, 300ms)",
              }}
            />
          ))}
          {/* Post-G0 batch — 'overlay' card hover effect; invisible for every
              other effect (see globals.css). */}
          <span className="theme-product-hover-overlay absolute inset-0 pointer-events-none" aria-hidden />
          {badge && (
            <span className={badge.className} style={badge.style}>
              {badge.label}
            </span>
          )}
          {secondaryBadge && (
            <span className={secondaryBadge.className} style={secondaryBadge.style}>
              {secondaryBadge.label}
            </span>
          )}
          <WishlistButton productId={product.id} />
          {desktopQuickAdd}
          {/* Phase B1 — `overlay` card style: title + price in a gradient
              strip over the image (mirrors FeaturedCollectionsSection's
              overlayText). */}
          {isOverlay && (vendorEl || titleEl || priceEl || stockEl) && (
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent px-2 pb-2 pt-6">
              {vendorEl}
              {titleEl}
              {priceEl}
              {stockEl}
            </div>
          )}
        </div>
      )}
      {!isOverlay && vendorEl}
      {!isOverlay && titleEl}
      {!isOverlay && priceEl}
      {!isOverlay && stockEl}
      {mobileQuickAdd}
    </div>
  );
}

// Renders via the product_card block's own sub-blocks (product_media/
// product_title/product_price), each independently toggleable — the
// biggest single rework in the storefront half of this rework, replacing
// what used to be fixed hardcoded card markup. Falls back to showing all
// three when no product_card block exists (a theme predating this rework
// would have none, per the breaking-migration note in the plan).
export default function ProductGridSection({ sectionId, settings, blocks }: { sectionId: string; settings: SectionSettings; blocks: ThemeBlock[] }) {
  const t = useT();
  const { shopSlug, shopBasePath, shop, outlets, themeConfig, previewToken, previewMode, autoDiscounts = [] } = useShop();
  const outletId = outlets[0]?.id;
  const { collectionId, limit: productLimit } = productGridQuery(settings);
  // The published home page fetches these on the server (lib/home-seed.tsx) for the
  // same first outlet, so the grid is in the first HTML instead of growing from 0px
  // after hydration (layout shift). A preview, or another outlet, fetches its own.
  const seed = useHomeSeed();
  const usableSeed = !previewToken && seed && seed.outletId === outletId ? seed : null;
  const seededProducts = usableSeed?.products[productGridKey(collectionId)]?.slice(0, productLimit);
  const seededCollections = usableSeed?.collections;
  const hasProductSeed = seededProducts !== undefined;
  const hasCollectionSeed = seededCollections !== undefined;
  const [products, setProducts] = useState<CardProduct[] | null>(seededProducts ?? null);
  const [collections, setCollections] = useState<Collection[]>(seededCollections ?? []);
  const quickAddLabel = typeof settings.quickAddLabel === "string" && settings.quickAddLabel ? settings.quickAddLabel : t("Add");
  const sectionTitle = typeof settings.sectionTitle === "string" ? settings.sectionTitle.trim() : "";
  // Defaults to shown, same "on by default, opt out" reasoning as
  // showCurrencyCode above — a merchant scoping a section to a collection
  // gets a working "View all" link with no extra step. Only ever has a real
  // target when collectionId is set (there's no "all products" browse page
  // in this app — see FeaturedCollectionsSection.tsx's own comment), so it's
  // gated on collectionSlug resolving below regardless of this setting.
  const showViewAll = settings.showViewAllButton !== false;
  const viewAllLabel = (typeof settings.viewAllLabel === "string" && settings.viewAllLabel.trim()) || t("View all");
  // §8.15 follow-up — settings.viewAllStyle 'button' opts this section's "View
  // all" into the outline secondary button (mirrors FeaturedCollectionsSection's
  // view_all_button); absent/'link' ⇒ today's exact plain accent link.
  const viewAllAsButton = settings.viewAllStyle === "button";
  const secondaryBtn = themeConfig?.globalSettings.buttons.secondary;
  const viewAllHover = resolveButtonHoverClass(secondaryBtn?.hoverEffect, secondaryBtn?.pressEffect);

  useEffect(() => {
    if (hasProductSeed) return;
    listProducts(shopSlug, outletId, collectionId, undefined, previewToken, undefined, productLimit)
      .then((res) => setProducts(res.slice(0, productLimit)))
      .catch(() => setProducts([]));
  }, [shopSlug, outletId, collectionId, productLimit, previewToken, hasProductSeed]);

  // Only fetched when scoped to a real collection — the common "all
  // products" case (collectionId unset) has no "View all" target at all, so
  // it skips this network call entirely.
  useEffect(() => {
    if (hasCollectionSeed) return;
    if (collectionId === undefined) {
      setCollections([]);
      return;
    }
    listCollections(shopSlug, previewToken)
      .then(setCollections)
      .catch(() => setCollections([]));
  }, [shopSlug, collectionId, previewToken, hasCollectionSeed]);

  const collectionSlug = collectionId !== undefined ? collections.find((c) => c.id === collectionId)?.slug : undefined;

  const desktopColumns = (settings.columns as number) ?? 3;
  const mobileColumns = mobileColumnsFor(desktopColumns, settings.mobileColumns);
  const columns = `${MOBILE_COLS_CLASS[mobileColumns]} ${DESKTOP_COLS_CLASS[desktopColumns] ?? DESKTOP_COLS_CLASS[3]}`;
  // Phase B1 — the section's own settings.cardStyle wins over the global
  // productCards.cardStyle default; density/align come from the global.
  const cardStyleKey =
    (settings.cardStyle as string) ?? themeConfig?.globalSettings.productCards?.cardStyle ?? "minimal";
  const cardDensityValue = themeConfig?.globalSettings.productCards?.density;
  const cardStyle = resolveCardStyleClass(cardStyleKey, cardDensityValue);
  const density = cardDensity(cardDensityValue);
  const alignClass = cardTextAlignClass(themeConfig?.globalSettings.productCards?.textAlign);
  // Per-section settings.imageAspect wins over the global productCards.imageAspect.
  const aspectClass = resolveCardAspectClass(
    (settings.imageAspect as string) ?? themeConfig?.globalSettings.productCards?.imageAspect,
  );

  const cardBlock = blocks.find((b) => b.type === "product_card" && b.visible);
  const subBlocks = cardBlock?.blocks ?? [];
  const titleBlock = subBlocks.find((b) => b.type === "product_title");
  const priceBlock = subBlocks.find((b) => b.type === "product_price");
  const showMedia = subBlocks.length === 0 || subBlocks.some((b) => b.type === "product_media" && b.visible);
  const showTitle = subBlocks.length === 0 || !!titleBlock?.visible;
  const showPrice = subBlocks.length === 0 || !!priceBlock?.visible;
  // §8.13.C item 18 — opt-in only: no `subBlocks.length === 0` fallback, so a
  // card predating these sub-blocks renders byte-identically.
  const showVendor = !!subBlocks.find((b) => b.type === "product_vendor")?.visible;
  const showStock = !!subBlocks.find((b) => b.type === "product_stock")?.visible;
  // Defaults to shown, not hidden — every other price display in this app
  // (PDP, cart, checkout, the legacy ProductCard.tsx) always shows the
  // currency symbol unconditionally; this toggle only exists so a merchant
  // can deliberately opt OUT for a minimalist look, not so a bare number
  // ships by default on a freshly-created section (the reported bug: cards
  // showing "199" with no glyph at all).
  const showCurrencyCode = priceBlock?.settings.showCurrencyCode !== false;

  const productCards = themeConfig?.globalSettings.productCards;
  const shopCartUsable = !!cardBlock && !!productCards;

  if (!products || products.length === 0) {
    return products ? <PreviewEmpty icon={Package} title={"No products to show yet"} hint={"Products you add appear here by themselves. If you chose a collection, it is still empty."} /> : null;
  }

  return (
    <div className="theme-gutter-x theme-section-py mx-auto" style={{ maxWidth: "var(--theme-max-width, 80rem)" }}>
      {(sectionTitle || (showViewAll && collectionSlug)) && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 theme-heading-gap">
          {sectionTitle && (
            <h2
              className="text-xl font-semibold"
              style={themeTextPresetStyle("h2")}
              dangerouslySetInnerHTML={{ __html: sanitizeDescriptionHtml(sectionTitle) }}
            />
          )}
          {showViewAll && collectionSlug &&
            (viewAllAsButton ? (
              <Link
                href={`${shopBasePath}/collections/${collectionSlug}`}
                className={`inline-block px-5 py-2.5 max-md:py-3 text-sm font-medium ${viewAllHover.className}`}
                style={resolveSecondaryButtonStyle(secondaryBtn)}
              >
                {viewAllLabel}
                {viewAllHover.showIcon && <ArrowRight className="theme-btn-icon turns inline-block ms-1.5 size-4 align-[-3px]" aria-hidden="true" />}
              </Link>
            ) : (
              <Link href={`${shopBasePath}/collections/${collectionSlug}`} className="tap text-sm font-medium text-accent-text hover:underline">
                {viewAllLabel}
              </Link>
            ))}
        </div>
      )}
      <div className={`grid ${columns} theme-grid-gap`}>
        {products.map((product, index) => {
          // globalSettings.badges — sold-out wins; else a discount is the
          // primary badge and NEW steps down to a small secondary chip
          // (stakeholder #6). "On sale" is an auto-discount OR a merchant
          // compare-at markdown, matching ProductCard so the badge % is
          // the same product on any surface (an auto-discount wins).
          const discounted = computeAutoDiscountedPrice(product, autoDiscounts);
          const compareAt = product.compareAtPrice ? Number(product.compareAtPrice) : 0;
          const markdown = compareAt > Number(product.price);
          const discountPercent = discounted
            ? Math.round((1 - Number(discounted.discountedPrice) / Number(discounted.originalPrice)) * 100)
            : markdown
              ? Math.round((1 - Number(product.price) / compareAt) * 100)
              : null;
          const cardBadges = resolveCardBadges(
            {
              soldOut: product.stockQuantity !== null && product.stockQuantity <= 0,
              isNew: product.isNew,
              onSale: !!discounted || markdown,
              discountPercent,
            },
            themeConfig?.globalSettings.badges,
            themeConfig?.globalSettings.colorSchemes,
            t,
          );
          return (
          <GridProductCard
            key={product.id}
            index={index}
            product={product}
            cardStyle={cardStyle}
            cardStyleKey={cardStyleKey}
            aspectClass={aspectClass}
            nameMargin={density.nameMargin}
            alignClass={alignClass}
            shopBasePath={shopBasePath}
            showMedia={showMedia}
            showTitle={showTitle}
            showPrice={showPrice}
            showVendor={showVendor}
            showStock={showStock}
            showCurrencyCode={showCurrencyCode}
            shopCurrency={shop?.currency}
            titleBlock={titleBlock}
            priceBlock={priceBlock}
            discounted={discounted}
            previewMode={previewMode}
            sectionId={sectionId}
            cardHoverEffect={themeConfig?.globalSettings.animations.cardHoverEffect}
            imageLoad={themeConfig?.globalSettings.animations.imageLoad}
            showCarousel={!!productCards?.showCarousel}
            nameStyle={productCards ? productCardNameStyle(productCards) : {}}
            badge={cardBadges.primary}
            secondaryBadge={cardBadges.secondary}
            salePriceStyle={themeConfig?.globalSettings.prices?.salePriceStyle}
            showCompareAt={themeConfig?.globalSettings.prices?.showCompareAt === true}
            desktopQuickAdd={
              shopCartUsable && productCards.quickAdd ? (
                <QuickAddButton
                  product={product}
                  price={discounted?.discountedPrice ?? Number(product.price)}
                  outletId={outletId}
                  background={productCards.quickAddBackground}
                  color={productCards.quickAddText}
                  fill={shop?.buttonFill}
                  label={quickAddLabel}
                  previewMode={previewMode}
                  tagProps={editableAttrs(previewMode, { id: PRODUCT_CARDS_SENTINEL_ID, sectionId, type: "add_to_cart_button" })}
                  className={
                    themeConfig?.globalSettings.animations.cardHoverEffect === "quick-add-slide"
                      ? QUICK_ADD_SLIDE_CLASS
                      : QUICK_ADD_DEFAULT_CLASS
                  }
                  style={
                    themeConfig?.globalSettings.animations.cardHoverEffect === "quick-add-slide"
                      ? { transitionDuration: "var(--motion-duration-base, 300ms)" }
                      : undefined
                  }
                />
              ) : null
            }
            mobileQuickAdd={
              shopCartUsable && productCards.mobileQuickAdd ? (
                <QuickAddButton
                  product={product}
                  price={discounted?.discountedPrice ?? Number(product.price)}
                  outletId={outletId}
                  background={productCards.quickAddBackground}
                  color={productCards.quickAddText}
                  fill={shop?.buttonFill}
                  label={quickAddLabel}
                  previewMode={previewMode}
                  tagProps={editableAttrs(previewMode, { id: PRODUCT_CARDS_SENTINEL_ID, sectionId, type: "add_to_cart_button" })}
                  className="relative tap sm:hidden mt-2 w-full h-8 text-xs font-medium rounded-full border border-stroke"
                />
              ) : null
            }
          />
          );
        })}
      </div>
    </div>
  );
}
