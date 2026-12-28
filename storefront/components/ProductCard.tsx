"use client";

import { track } from "@/lib/analytics";
import Link from "next/link";
import { useShop } from "@/lib/shop-context";
import { stripHtmlToText } from "@/lib/sanitize-html";
import { productCardNameStyle } from "@/lib/theme-element-style";
import { resolveCardBadges } from "@/lib/product-badge";
import { cardDensity, cardTextAlignClass, resolveCardAspectClass, resolveCardStyleClass } from "@/lib/product-card-style";
import { compareAtPrices, computeAutoDiscountedPrice } from "@/lib/auto-discounts";
import type { PriceSettings } from "@/lib/theme-config-types";
import CurrencySymbol from "@/components/CurrencySymbol";
import WishlistButton from "@/components/WishlistButton";
import { useProductCardImageIndex } from "@/lib/use-product-card-image-index";
import type { CardProduct } from "@/lib/types";
import StoreImage from "@/components/StoreImage";
import { formatPriceAmount } from "@/lib/currency";
import { useT, rich } from "@/lib/i18n";

// Struck-through original + discounted price, shared by the grid and list
// card layouts below — an active auto discount needs zero customer action
// to show up here (see lib/auto-discounts.ts).
function PriceDisplay({
  product,
  currency,
  discounted,
  saleStyle,
  showCompareAt,
}: {
  product: CardProduct;
  currency: string | undefined;
  discounted: ReturnType<typeof computeAutoDiscountedPrice>;
  saleStyle?: PriceSettings["salePriceStyle"];
  showCompareAt?: boolean;
}) {
  const shown = discounted ?? (showCompareAt ? compareAtPrices(product) : null);
  if (!shown) {
    return (
      <>
        {formatPriceAmount(product.price, currency)} <span className="font-normal text-price-main"><CurrencySymbol code={currency} /></span>
      </>
    );
  }
  return (
    <>
      <span className="line-through text-price-main font-normal me-1.5">
        {formatPriceAmount(shown.originalPrice, currency)} <CurrencySymbol code={currency} />
      </span>
      {/* Phase B1 — `text-sale-price` (default #dc2626 = the old `text-red-600`),
          overridable via prices.salePriceColor. `strikethrough-only` drops the
          colour entirely (only the struck original marks the discount). */}
      <span className={saleStyle === "strikethrough-only" ? "" : "text-sale-price"}>
        {formatPriceAmount(shown.discountedPrice, currency)} <span className="font-normal"><CurrencySymbol code={currency} /></span>
      </span>
    </>
  );
}

// shortSummary is the field meant for exactly this (a one-liner, plain
// text) — description is rich-text HTML meant for the PDP body, only used
// here as a fallback so a card excerpt still has *something* rather than
// silently showing nothing when a merchant filled in the long description
// but never touched the short one.
function cardExcerpt(product: CardProduct): string | null {
  if (product.shortSummary) return product.shortSummary;
  if (product.description) return stripHtmlToText(product.description);
  return null;
}

export default function ProductCard({
  product,
  orientation,
  deliveryEstimate,
}: {
  product: CardProduct;
  orientation: "grid" | "list";
  // #13 — "Today" / "Tomorrow" from the collection page (shop-level cutoff,
  // resolved once there); undefined/null on every other surface (search,
  // related, product_tabs) so no line renders.
  deliveryEstimate?: "Today" | "Tomorrow" | null;
}) {
  const t = useT();
  const { shop, shopBasePath, themeConfig, autoDiscounts = [] } = useShop();
  const discounted = computeAutoDiscountedPrice(product, autoDiscounts);
  // No-op without consent (lib/analytics.ts); never delays the navigation.
  const reportSelect = () =>
    track("select_item", { items: [{ id: product.id, name: product.name, price: Number(product.price) }] });
  const outOfStock = product.stockQuantity !== null && product.stockQuantity <= 0;
  const excerpt = cardExcerpt(product);
  const productCards = themeConfig?.globalSettings.productCards;
  const cardHoverEffect = themeConfig?.globalSettings.animations.cardHoverEffect;
  // globalSettings.badges wiring — sold-out wins; else a discount is the
  // primary badge and NEW steps down to a small secondary chip; NEW alone
  // gets the primary treatment. {null, null} for an un-themed shop, where
  // the legacy "Out of stock" pill still renders below. "On sale" here is
  // an auto-discount OR a merchant compare-at markdown (stakeholder #6).
  const compareAt = product.compareAtPrice ? Number(product.compareAtPrice) : 0;
  const markdown = compareAt > Number(product.price);
  const onSale = !!discounted || markdown;
  const discountPercent = discounted
    ? Math.round((1 - Number(discounted.discountedPrice) / Number(discounted.originalPrice)) * 100)
    : markdown
      ? Math.round((1 - Number(product.price) / compareAt) * 100)
      : null;
  const { primary: badge, secondary: secondaryBadge } = resolveCardBadges(
    { soldOut: outOfStock, isNew: product.isNew, onSale, discountPercent },
    themeConfig?.globalSettings.badges,
    themeConfig?.globalSettings.colorSchemes,
    t,
  );
  const images = product.images.length > 0 ? product.images.map((i) => i.url) : [product.thumbnail];
  // Post-G0 batch — animations.imageLoad: 'fade'. StoreImage fades each image in as it
  // arrives; unset (the default) shows it as soon as it is decoded. Which image of the
  // card is on top is the carousel/swap activeIndex below either way.
  const imageLoadFade = themeConfig?.globalSettings.animations.imageLoad === "fade";
  const { activeIndex, handlers } = useProductCardImageIndex(images.length, {
    cycle: !!productCards?.showCarousel,
    swapOnHover: cardHoverEffect === "swap",
  });
  const nameStyle = productCards ? productCardNameStyle(productCards) : undefined;
  // Phase B1 — global card style / aspect / density / text-align. Each unset ⇒
  // today's default (minimal "" / aspect-square / mt-3 + excerpt / left).
  const cardStyleClass = resolveCardStyleClass(productCards?.cardStyle, productCards?.density);
  const aspectClass = resolveCardAspectClass(productCards?.imageAspect);
  const density = cardDensity(productCards?.density);
  const alignClass = cardTextAlignClass(productCards?.textAlign);
  const saleStyle = themeConfig?.globalSettings.prices?.salePriceStyle;

  // #13 — same-day earliest-delivery line, only when the collection page
  // passed a resolved label (feature on + shop cutoff configured).
  const deliveryLine = deliveryEstimate ? (
    <p className={`text-xs text-price-main mt-0.5 ${orientation === "grid" ? alignClass : ""}`}>
      {rich(t("Earliest Delivery: {day}"), {
        day: <span className="font-medium text-product-name">{deliveryEstimate === "Today" ? t("Today") : t("Tomorrow")}</span>,
      })}
    </p>
  ) : null;

  if (orientation === "list") {
    return (
      <Link
        href={`${shopBasePath}/products/${product.slug}`}
        className="flex gap-4 items-center border-b border-stroke py-4"
        onClick={reportSelect}
      >
        <StoreImage sizes="80px" maxWidth={80} src={product.thumbnail} alt={product.name} className="size-20 theme-round-md object-cover shrink-0 bg-black/5" />
        <div className="min-w-0 flex-1">
          <p className="font-medium truncate text-product-name" style={nameStyle} title={product.name}>{product.name}</p>
          {product.shortSummary && <p className="text-sm text-price-main truncate">{product.shortSummary}</p>}
          <p className="text-sm font-semibold mt-1 text-product-name">
            <PriceDisplay product={product} currency={shop?.currency} discounted={discounted} saleStyle={saleStyle} showCompareAt={themeConfig?.globalSettings.prices?.showCompareAt === true} />
          </p>
          {outOfStock && <p className="text-xs text-red-600 mt-0.5">{t("Out of stock")}</p>}
          {deliveryLine}
        </div>
      </Link>
    );
  }

  // A <div> with one full-card link under the wishlist button, not one big <a>
  // (a <button> inside <a> is invalid HTML); see GridProductCard.
  return (
    <div
      className={`theme-product-card block group relative transition-all ${cardStyleClass}`}
      // Phase A — the `rise` hover transform animates at the card-hover motion
      // duration (300ms fallback = today), matching GridProductCard.
      style={{ transitionDuration: "var(--theme-card-hover-transition-duration, 300ms)" }}
      {...handlers}
    >
      <Link
        href={`${shopBasePath}/products/${product.slug}`}
        onClick={reportSelect}
        aria-label={product.name}
        className="absolute inset-0 z-[1] rounded-[inherit]"
        data-product-card-link
      />
      <div
        className={`${aspectClass} theme-round-lg overflow-hidden bg-black/5 relative shadow-sm shadow-black/5 group-hover:shadow-lg group-hover:shadow-black/10 transition-shadow`}
        style={{ transitionDuration: "var(--motion-duration-base, 300ms)" }}
      >
        {images.map((url, i) => (
          <StoreImage sizes="(min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw" maxWidth={600}
            key={url}
            src={url}
            alt={product.name}
            fadeIn={imageLoadFade}
            className="theme-product-image absolute inset-0 w-full h-full object-cover transition-opacity"
            style={{
              opacity: i === activeIndex ? 1 : 0,
              transitionDuration: imageLoadFade ? "var(--motion-duration-base, 300ms)" : "var(--motion-duration-fast, 150ms)",
            }}
          />
        ))}
        {/* Post-G0 batch — 'overlay' card hover effect (see globals.css);
            invisible (opacity 0) for every other effect. */}
        <span className="theme-product-hover-overlay absolute inset-0 pointer-events-none" aria-hidden />
        {badge ? (
          <span className={badge.className} style={badge.style}>
            {badge.label}
          </span>
        ) : outOfStock ? (
          <span className="absolute top-2 end-2 rounded-full bg-background/90 px-2 py-0.5 text-xs font-medium text-red-600">
            {t("Out of stock")}
          </span>
        ) : null}
        {secondaryBadge && (
          <span className={secondaryBadge.className} style={secondaryBadge.style}>
            {secondaryBadge.label}
          </span>
        )}
        <WishlistButton productId={product.id} />
      </div>
      {/* Single-line ellipsis so long bouquet/gift names never wrap and break
          card-row alignment across a grid; full name available on hover. */}
      <p className={`${density.nameMargin} text-[15px] leading-snug truncate text-product-name ${alignClass}`} style={nameStyle} title={product.name}>{product.name}</p>
      <p className={`text-sm font-semibold mt-1 text-product-name ${alignClass}`}>
        <PriceDisplay product={product} currency={shop?.currency} discounted={discounted} saleStyle={saleStyle} showCompareAt={themeConfig?.globalSettings.prices?.showCompareAt === true} />
      </p>
      {deliveryLine}
      {productCards?.showProductDescriptions && density.showExcerpt && excerpt && (
        <p className="mt-1 text-xs leading-snug line-clamp-2 text-price-main">{excerpt}</p>
      )}
    </div>
  );
}
