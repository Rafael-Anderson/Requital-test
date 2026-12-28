"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ShieldCheck, Truck, Store } from "lucide-react";
import { useShop } from "@/lib/shop-context";
import { MAX_GIFT_CARD_UNITS, MAX_LINE_QUANTITY, useCart } from "@/lib/cart";
import { useFlyToCart } from "@/lib/fly-to-cart";
import { usePublishHeight } from "@/lib/use-publish-height";
import { track } from "@/lib/analytics";
import { HttpError, getProductBySlug, listProducts, listCollections } from "@/lib/api";
import NotFoundContent from "@/components/NotFoundContent";
import { sanitizeDescriptionHtml } from "@/lib/sanitize-html";
import { stockLabel } from "@/lib/stock-label";
import { resolveDeliveryTimeEstimate, formatDeliveryTimeLabel } from "@/lib/delivery-time";
import { iconStyleProps } from "@/lib/icon-style";
import { storeButtonClassName } from "@/lib/button-style";
import { buildWhatsAppUrl } from "@/lib/whatsapp-button";
import { computeAutoDiscountedPrice } from "@/lib/auto-discounts";
import { resolveEarliestDeliveryLabel } from "@/lib/earliest-delivery";
import ProductGallery from "@/components/ProductGallery";
import RelatedProducts from "@/components/RelatedProducts";
import NotifyMeForm from "@/components/NotifyMeForm";
import AdditionalInfoAccordion from "@/components/AdditionalInfoAccordion";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import CurrencySymbol from "@/components/CurrencySymbol";
import BnplWidgetCard from "@/components/BnplWidgetCard";
import TabbyPromoBanner from "@/components/TabbyPromoBanner";
import { tamaraWidgetPublicKey } from "@/lib/bnpl-widgets";
import type { CardProduct, Collection, Product, ProductVariant, Shop } from "@/lib/types";
import StoreImage from "@/components/StoreImage";
import { optionSwatches } from "@/lib/swatches";
import { formatPriceAmount } from "@/lib/currency";
import { useT, rich } from "@/lib/i18n";

// One selected value id per option, in option order (index i -> product.options[i]).
type Selection = (number | null)[];

function variantOptionValueIds(v: ProductVariant): (number | null)[] {
  return [v.optionValue1Id, v.optionValue2Id, v.optionValue3Id];
}

// The backend always regenerates the FULL cartesian product of a product's
// current option values (see ProductsService.updateOptions) — there's never
// a partial/sparse combination, so any selection built from the option
// value lists always resolves to a real variant. No "unavailable
// combination" state to handle here.
function findVariant(product: Product, selection: Selection): ProductVariant | undefined {
  return product.variants.find((v) =>
    variantOptionValueIds(v).slice(0, selection.length).every((id, i) => id === selection[i]),
  );
}

// initialProduct: the same product the server rendered (page.tsx), fetched for
// initialOutletId. Used as the first state so the page is in the HTML; the
// client fetch below runs only when it does not match (preview, another outlet).
function initialSelection(p: Product | null): Selection {
  return p?.variants[0] ? variantOptionValueIds(p.variants[0]).slice(0, p.options.length) : [];
}

export default function ProductDetailClient({
  initialProduct,
  initialOutletId,
}: { initialProduct?: Product; initialOutletId?: number } = {}) {
  const t = useT();
  const params = useParams<{ shop: string; slug: string }>();
  const router = useRouter();
  const { shopSlug, shopBasePath, shop, outlets, previewToken, autoDiscounts = [], themeConfig } = useShop();
  const { addItem, clear } = useCart();
  const { flyToCart } = useFlyToCart();
  const defaultOutletId = outlets[0]?.id;

  const seeded = initialProduct && initialProduct.slug === params.slug ? initialProduct : null;
  const [product, setProduct] = useState<Product | null>(seeded);
  const [selection, setSelection] = useState<Selection>(() => initialSelection(seeded));
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState("");
  const [added, setAdded] = useState(false);
  // Gift Cards — the denomination/custom amount the shopper picked. null
  // until they've actually chosen one, even if a default gets pre-selected
  // below (so "no selection yet" and "selected the first preset" stay
  // distinguishable while the product is loading).
  const [giftCardAmount, setGiftCardAmount] = useState<number | null>(() =>
    seeded?.isGiftCard ? (seeded.giftCardDenominations?.[0] ?? null) : null,
  );
  const [customGiftCardAmount, setCustomGiftCardAmount] = useState("");
  // Breadcrumb (3A) and "You might also want" (3C) — both need data this
  // page's own product fetch doesn't return, so they're separate requests.
  const [collections, setCollections] = useState<Collection[]>([]);
  const [addons, setAddons] = useState<CardProduct[]>([]);
  // True only for a real 404 (an old or mistyped URL), as opposed to a failed
  // request; shows the not-found state and reports it to the 404 log.
  const [missing, setMissing] = useState(false);

  // The server already rendered this exact request (same slug and outlet, no
  // preview token): keep it and only record the view.
  const serverRenderedKey = seeded && !previewToken ? `${seeded.slug}|${initialOutletId ?? ""}` : null;
  useEffect(() => {
    if (serverRenderedKey && serverRenderedKey === `${params.slug}|${defaultOutletId ?? ""}` && seeded) {
      track("view_item", {
        items: [{ id: seeded.id, name: seeded.name, price: Number(seeded.price), brand: seeded.brand?.name }],
      });
      return;
    }
    getProductBySlug(shopSlug, params.slug, defaultOutletId, previewToken)
      .then((p) => {
        track("view_item", {
          items: [{ id: p.id, name: p.name, price: Number(p.price), brand: p.brand?.name }],
        });
        setProduct(p);
        setSelection(initialSelection(p));
        setGiftCardAmount(p.isGiftCard ? (p.giftCardDenominations?.[0] ?? null) : null);
        setCustomGiftCardAmount("");
      })
      .catch((err) => {
        setProduct(null);
        setMissing(err instanceof HttpError && err.status === 404);
      });
    // seeded and serverRenderedKey only describe the first render; they must not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopSlug, params.slug, defaultOutletId, previewToken]);

  useEffect(() => {
    listCollections(shopSlug, previewToken).then(setCollections).catch(() => setCollections([]));
  }, [shopSlug, previewToken]);

  useEffect(() => {
    listProducts(shopSlug, defaultOutletId, undefined, true)
      .then(setAddons)
      .catch(() => setAddons([]));
  }, [shopSlug, defaultOutletId]);

  const selectedVariant = useMemo(
    () => (product && product.hasVariants ? findVariant(product, selection) : undefined),
    [product, selection],
  );

  // The variant's own photo (if it has one) takes over the gallery's first
  // slot rather than living in a second, competing image area — reset to it
  // any time the selection actually changes which variant (and therefore
  // which photo) is current.
  const galleryImages = useMemo(() => {
    if (!product) return [];
    const base = product.images.length > 0 ? product.images.map((i) => i.url) : [product.thumbnail];
    if (selectedVariant?.imageUrl && !base.includes(selectedVariant.imageUrl)) {
      return [selectedVariant.imageUrl, ...base];
    }
    return base;
  }, [product, selectedVariant]);
  useEffect(() => {
    setActiveImageIndex(0);
  }, [selectedVariant?.imageUrl]);

  // Sticky mobile add-to-cart: shows once the *real* CTA has scrolled out of
  // view, so a long description/gallery never leaves the purchase action
  // more than a thumb-reach away — see the Phase 2 brief's "sticky on mobile
  // if the page is long".
  const ctaRef = useRef<HTMLDivElement>(null);
  const [ctaVisible, setCtaVisible] = useState(true);
  // The sticky mobile bar publishes its height so the floating buttons stack above it (see usePublishHeight).
  const stickyBarRef = useRef<HTMLDivElement>(null);
  usePublishHeight(stickyBarRef, "--sticky-bar-h", !ctaVisible);
  useEffect(() => {
    const el = ctaRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setCtaVisible(entry.isIntersecting), { threshold: 0 });
    observer.observe(el);
    return () => observer.disconnect();
  }, [product?.id]);

  if (missing) return <NotFoundContent />;
  if (!product) return <p className="text-zinc-500">{t("Loading…")}</p>;

  const displayPrice = product.isGiftCard ? (giftCardAmount ?? 0) : (selectedVariant?.price ?? product.price);
  const displayCompareAtPrice = product.isGiftCard ? null : (selectedVariant?.compareAtPrice ?? null);
  // A live auto-apply discount (see lib/auto-discounts.ts) takes priority
  // over the merchant-set compareAtPrice below when both exist, rather than
  // trying to stack two struck-through prices on one line.
  const autoDiscounted = product.isGiftCard
    ? null
    : computeAutoDiscountedPrice({ id: product.id, price: String(displayPrice), collections: product.collections }, autoDiscounts);
  // A gift card isn't physical inventory — no stock concept applies (see
  // schema.prisma's comment on product.isGiftCard). null here means "don't
  // show a stock line," same as any other untracked product.
  const displayStock = product.isGiftCard ? null : product.hasVariants ? (selectedVariant?.stockQuantity ?? null) : product.stockQuantity;
  const stock = product.isGiftCard ? null : stockLabel(displayStock, t);
  const outOfStock = stock?.tone === "out";
  // Stock, then the order size limit (lib/cart.tsx), which the cart enforces again.
  const orderCap = product.isGiftCard ? MAX_GIFT_CARD_UNITS : MAX_LINE_QUANTITY;
  const maxQty = Math.min(displayStock ?? Infinity, orderCap);
  const giftCardAmountValid = !product.isGiftCard || (giftCardAmount !== null && giftCardAmount > 0);
  const zoomEnabled = shop?.productImageZoomEnabled !== false;

  const deliveryAvailable = outlets.some((o) => o.deliveryEnabled);
  const pickupAvailable = outlets.some((o) => o.pickupEnabled);
  // Replaces the old stock-status text (● In stock / Only N left) — see
  // the stock+fulfillment line below. Out of stock keeps its own message
  // instead; a delivery estimate is meaningless for something unavailable.
  const deliveryTime =
    shop && !product.isGiftCard && !outOfStock ? resolveDeliveryTimeEstimate(product, shop, outlets) : null;
  const deliveryTimeLabel = deliveryTime && formatDeliveryTimeLabel(deliveryTime, t);
  const tamaraKey = tamaraWidgetPublicKey(product, shop);

  // Theme builder > Theme settings > Product page — toggles/colors for the
  // stock+fulfillment line below; falls back to the same values
  // DEFAULT_THEME_CONFIG.globalSettings.productPage ships (see backend
  // constants.ts) when a published theme predates this category, matching
  // CollectionPageSettings' own "guard past the category itself, not just
  // themeConfig" precedent.
  const productPageSettings = themeConfig?.globalSettings.productPage;
  const showStockIndicator = productPageSettings?.showStockIndicator ?? true;
  const showDeliveryIndicator = productPageSettings?.showDeliveryIndicator ?? true;
  const showPickupIndicator = productPageSettings?.showPickupIndicator ?? true;
  const showSwatches = productPageSettings?.optionStyle === "swatch";
  const showBnplWidget = productPageSettings?.showBnplWidget ?? true;
  // #13 — same "Earliest Delivery: Today / Tomorrow" line as the collection
  // card; opt-in (default off), null unless the shop configured a cutoff.
  const earliestDelivery = productPageSettings?.showEarliestDelivery
    ? resolveEarliestDeliveryLabel(shop?.sameDayCutoffTime, shop?.timezone)
    : null;
  const fulfillmentTextColor = productPageSettings?.fulfillmentTextColor || undefined;
  const stockToneColor: Record<"ok" | "low" | "out", string> = {
    ok: productPageSettings?.inStockColor || "#15803d",
    low: productPageSettings?.lowStockColor || "#d97706",
    out: productPageSettings?.outOfStockColor || "#dc2626",
  };

  // "cart" (default): normal Add to Cart. "buy_now": Add to Cart becomes a
  // single-item Buy Now that skips straight to checkout. "contact": no cart
  // interaction at all — a WhatsApp/contact CTA replaces it entirely. See
  // TopBar.tsx's CartIconButton for the matching nav-icon gate.
  const cartMode: "cart" | "buy_now" | "contact" = !shop?.disableStoreCart
    ? "cart"
    : shop.cartDisabledMode === "contact_to_order"
      ? "contact"
      : "buy_now";
  const contactWhatsAppUrl =
    cartMode === "contact"
      ? buildWhatsAppUrl(shop?.whatsappCountryCode ?? null, shop?.whatsappNumber ?? null, t("Hi, I'm interested in {name}", { name: product.name }))
      : null;

  function buildCartItem(product: CardProduct) {
    return {
      productId: product.id,
      variantId: selectedVariant?.id,
      variantLabel: selectedVariant?.label ?? undefined,
      name: product.name,
      // Display-consistency only: the server independently recomputes and
      // enforces the auto-discounted price at order-creation time (see
      // ProductsService.resolveOrderItems), never trusting this client
      // value — this just keeps the cart/checkout total matching what the
      // PDP already showed instead of silently reverting to full price.
      price: autoDiscounted?.discountedPrice ?? Number(displayPrice),
      thumbnail: galleryImages[0] ?? product.thumbnail,
      maxStock: displayStock,
      isGiftCard: product.isGiftCard || undefined,
      note: note.trim() || undefined,
      // Carried for the checkout tax quote only; the server re-resolves it.
      taxRate: product.taxRate,
    };
  }

  function handleAddToCart() {
    if (!product || defaultOutletId === undefined) return;
    if (product.hasVariants && !selectedVariant) return;
    if (product.isGiftCard && !giftCardAmountValid) return;
    if (cartMode === "buy_now") {
      // Shop-wide "no persistent cart" mode — the only button this shop
      // shows already means Buy Now, so Add to Cart's own click has to
      // behave like one. Replaces whatever's already in the cart, not
      // merges — a single-item purchase, not a continuation of browsing.
      clear();
      addItem(buildCartItem(product), quantity, defaultOutletId);
      router.push(`${shopBasePath}/checkout`);
      return;
    }
    addItem(buildCartItem(product), quantity, defaultOutletId);
    setAdded(true);
    setTimeout(() => setAdded(false), 1500);
    // §8.13.C item 16 — decorative only; no-ops unless the theme opts in.
    // Not on the buy_now branch above (it navigates straight to checkout).
    flyToCart(document.querySelector<HTMLElement>("[data-pdp-fly-source]"));
  }

  // Real "Buy Now" button (storefront-v2 Phase 3B) — only rendered
  // alongside Add to Cart in normal cartMode; the shop-wide buy_now-only
  // mode already gets this exact behavior from handleAddToCart above, and
  // contact mode has no cart interaction at all.
  function handleBuyNow() {
    if (!product || defaultOutletId === undefined) return;
    if (product.hasVariants && !selectedVariant) return;
    if (product.isGiftCard && !giftCardAmountValid) return;
    clear();
    addItem(buildCartItem(product), quantity, defaultOutletId);
    router.push(`${shopBasePath}/checkout`);
  }

  const addToCartLabel = added
    ? t("Added ✓")
    : product.isGiftCard && !giftCardAmountValid
      ? t("Choose an amount")
      : outOfStock
        ? t("Out of stock")
        : cartMode === "buy_now"
          ? t("Buy Now")
          : t("Add to cart");
  const pdpLayout = shop?.pdpLayout ?? "gallery_left";

  // Shared between the main CTA and the sticky mobile duplicate below — one
  // branch to keep in sync, not two. contact_to_order mode: WhatsApp link, or
  // a disabled-looking static button if the shop has no whatsappNumber
  // configured yet (a merchant config gap, not a shopper-facing error to
  // handle richly). Normal cart mode renders two real buttons side by side —
  // Add to Cart (secondary, the shop's own Add-to-Cart color) and Buy Now
  // (primary, the shop's own Button color) — rather than one button whose
  // behavior changes; both share the passed-in className for sizing, nested
  // inside a flex-1 wrapper so they split the available width evenly.
  function primaryCtaElement(className: string) {
    if (cartMode === "contact") {
      if (contactWhatsAppUrl) {
        return (
          <a
            href={contactWhatsAppUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex items-center justify-center ${className} ${storeButtonClassName(shop, "add-to-cart")}`}
          >
            {t("Contact to order")}
          </a>
        );
      }
      return (
        <span className={`inline-flex items-center justify-center opacity-50 cursor-not-allowed ${className} ${storeButtonClassName(shop, "add-to-cart")}`}>
          {t("Contact us to order")}
        </span>
      );
    }
    if (cartMode === "cart") {
      const disabled = defaultOutletId === undefined || outOfStock || !giftCardAmountValid;
      return (
        <div className="flex-1 flex gap-2 max-sm:min-w-44">
          <button
            type="button"
            onClick={handleAddToCart}
            disabled={disabled}
            className={`${className} ${storeButtonClassName(shop, "add-to-cart")}`}
          >
            {addToCartLabel}
          </button>
          <button
            type="button"
            onClick={handleBuyNow}
            disabled={disabled}
            className={`${className} ${storeButtonClassName(shop, "button")}`}
          >
            {t("Buy Now")}
          </button>
        </div>
      );
    }
    return (
      <button
        type="button"
        onClick={handleAddToCart}
        disabled={defaultOutletId === undefined || outOfStock || !giftCardAmountValid}
        className={`${className} ${storeButtonClassName(shop, "add-to-cart")}`}
      >
        {addToCartLabel}
      </button>
    );
  }

  const imageAltByUrl = Object.fromEntries(
    (product.images ?? []).filter((i) => i.alt?.trim()).map((i) => [i.url, i.alt!.trim()]),
  );

  const galleryEl = (
    <ProductGallery
      images={galleryImages}
      activeIndex={activeImageIndex}
      onActiveIndexChange={setActiveImageIndex}
      productName={product.name}
      altByUrl={imageAltByUrl}
      zoomEnabled={zoomEnabled}
    />
  );

  const infoColumn = (
        <div>
          <h1 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-product-name">{product.name}</h1>

          <div className="flex items-baseline gap-2 mt-2">
            {autoDiscounted ? (
              <>
                <p className="text-sm text-price-secondary line-through">
                  {formatPriceAmount(autoDiscounted.originalPrice, shop?.currency)} <CurrencySymbol code={shop?.currency} />
                </p>
                <p className="text-xl font-semibold text-red-600">
                  {formatPriceAmount(autoDiscounted.discountedPrice, shop?.currency)} <span className="text-base font-normal"><CurrencySymbol code={shop?.currency} /></span>
                </p>
              </>
            ) : (
              <>
                <p className="text-xl font-semibold text-product-name">
                  {formatPriceAmount(displayPrice, shop?.currency)} <span className="text-base font-normal text-price-main"><CurrencySymbol code={shop?.currency} /></span>
                </p>
                {displayCompareAtPrice && (
                  <p className="text-sm text-price-secondary line-through">
                    {formatPriceAmount(displayCompareAtPrice, shop?.currency)} <CurrencySymbol code={shop?.currency} />
                  </p>
                )}
              </>
            )}
          </div>

          {/* Tabby "pay in 4" banner, right under the price as Tabby's docs
              advise. The amount is what this line costs (unit price after any
              automatic discount, times the quantity), so it re-renders when the
              variant or quantity changes. Hidden for gift cards, by the theme's
              Product page "Show Buy Now Pay Later card" switch, by the shop's
              own "Show Tabby banner on product pages" switch, or when Tabby is
              not set up (lib/tabby-promo.ts). */}
          {showBnplWidget && !product.isGiftCard && (
            <TabbyPromoBanner
              shop={shop}
              source="product"
              amount={Number(autoDiscounted?.discountedPrice ?? displayPrice) * quantity}
              className="mt-3"
            />
          )}

          {product.shortSummary && <p className="text-zinc-600 mt-3">{product.shortSummary}</p>}

          {product.hasVariants && (
            <div className="mt-5 space-y-4">
              {product.options.map((option, i) => {
                const swatches = showSwatches ? optionSwatches(product, i) : null;
                return (
                  <div key={option.id}>
                    <p className="text-sm font-medium mb-1.5">
                      {option.name}
                      {selection[i] && (
                        <span className="text-zinc-500 font-normal">
                          {": "}
                          {option.values.find((v) => v.id === selection[i])?.value}
                        </span>
                      )}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {option.values.map((value) => {
                        const active = selection[i] === value.id;
                        const swatch = swatches?.get(value.id);
                        const pick = () => setSelection((s) => s.map((v, idx) => (idx === i ? value.id : v)));
                        if (swatch) {
                          // The tap area is 44px; the ring sits on the colour or photo inside it.
                          const ring = active ? "outline-2 outline-accent" : "outline-1 outline-black/15";
                          return (
                            <button
                              key={value.id}
                              type="button"
                              aria-pressed={active}
                              aria-label={value.value}
                              title={value.value}
                              onClick={pick}
                              className="flex min-h-11 min-w-11 items-center justify-center cursor-pointer"
                            >
                              {"color" in swatch ? (
                                <span className={`size-8 rounded-full outline-offset-2 ${ring}`} style={{ background: swatch.color }} />
                              ) : (
                                <StoreImage sizes="56px" maxWidth={56} src={swatch.image} alt="" className={`size-14 rounded-lg object-cover outline-offset-2 ${ring}`} />
                              )}
                            </button>
                          );
                        }
                        return (
                          <button
                            key={value.id}
                            type="button"
                            aria-pressed={active}
                            onClick={pick}
                            className={`min-w-11 px-3.5 py-2 max-md:min-h-11 rounded-lg border text-sm font-medium transition-colors cursor-pointer ${
                              active
                                ? "border-accent bg-accent/10 text-accent-text"
                                : "border-stroke hover:border-black/30"
                            }`}
                          >
                            {value.value}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Gift Cards — denomination picker (+ an optional custom-amount
              field, only rendered when the merchant configured a min/max)
              instead of the variant selectors above, which don't apply to
              this product type at all. */}
          {product.isGiftCard && (
            <div className="mt-5 space-y-3">
              {product.giftCardDenominations && product.giftCardDenominations.length > 0 && (
                <div>
                  <p className="text-sm font-medium mb-1.5">{t("Amount")}</p>
                  <div className="flex flex-wrap gap-2">
                    {product.giftCardDenominations.map((amount) => {
                      const active = giftCardAmount === amount && customGiftCardAmount === "";
                      return (
                        <button
                          key={amount}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            setGiftCardAmount(amount);
                            setCustomGiftCardAmount("");
                          }}
                          className={`min-w-16 px-3.5 py-2 max-md:min-h-11 rounded-lg border text-sm font-medium transition-colors cursor-pointer ${
                            active ? "border-accent bg-accent/10 text-accent-text" : "border-stroke hover:border-black/30"
                          }`}
                        >
                          {amount} <CurrencySymbol code={shop?.currency} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {product.giftCardCustomAmountMin && product.giftCardCustomAmountMax && (
                <div>
                  <label className="text-sm font-medium block mb-1.5">
                    {rich(
                      t("Or enter a custom amount ({min}–{max} {currency})", {
                        min: product.giftCardCustomAmountMin,
                        max: product.giftCardCustomAmountMax,
                      }),
                      { currency: <CurrencySymbol code={shop?.currency} /> },
                    )}
                  </label>
                  <input
                    type="number"
                    min={Number(product.giftCardCustomAmountMin)}
                    max={Number(product.giftCardCustomAmountMax)}
                    value={customGiftCardAmount}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setCustomGiftCardAmount(raw);
                      const parsed = Number(raw);
                      setGiftCardAmount(raw && !Number.isNaN(parsed) ? parsed : null);
                    }}
                    placeholder={t("Custom amount")}
                    className="h-10 max-md:h-11 w-full max-w-40 rounded-lg border border-stroke bg-white px-3 text-sm outline-none focus:border-accent transition-colors"
                  />
                </div>
              )}
            </div>
          )}

          {/* Stock + fulfillment visibility — real data only (per-outlet
              delivery/pickup flags, per-variant stock when tracked), never
              fabricated messaging. Doesn't apply to a gift card (no stock,
              no physical fulfillment) — see the trust row below instead.
              Out of stock keeps its own message; any other state shows the
              resolved delivery-time estimate instead of raw stock text
              (product override if set, else the shop default — see
              lib/delivery-time.ts). */}
          {!product.isGiftCard && (
            <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm">
              {showStockIndicator && outOfStock && stock && (
                <span className="font-medium" style={{ color: stockToneColor.out }}>
                  {"● "}
                  {stock.text}
                </span>
              )}
              {showStockIndicator && !outOfStock && deliveryTimeLabel && (
                <span className="font-medium" style={{ color: stockToneColor.ok }}>
                  {"● "}
                  {deliveryTimeLabel}
                </span>
              )}
              {showDeliveryIndicator && deliveryAvailable && (
                <span className={fulfillmentTextColor ? undefined : "text-zinc-500"} style={fulfillmentTextColor ? { color: fulfillmentTextColor } : undefined}>
                  {t("Delivery available")}
                </span>
              )}
              {showPickupIndicator && pickupAvailable && (
                <span className={fulfillmentTextColor ? undefined : "text-zinc-500"} style={fulfillmentTextColor ? { color: fulfillmentTextColor } : undefined}>
                  {t("Pickup available")}
                </span>
              )}
            </div>
          )}

          {!product.isGiftCard && earliestDelivery && (
            <p className="mt-2 text-sm" style={fulfillmentTextColor ? { color: fulfillmentTextColor } : undefined}>
              <span className={fulfillmentTextColor ? undefined : "text-zinc-500"}>{t("Earliest Delivery:")} </span>
              <span className="font-medium text-product-name">{earliestDelivery === "Today" ? t("Today") : t("Tomorrow")}</span>
            </p>
          )}

          <div ref={ctaRef} className="mt-5 flex items-center gap-3 max-md:flex-wrap">
            {cartMode !== "contact" && (
              <div className="flex items-center border border-stroke rounded-lg shrink-0">
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  disabled={outOfStock}
                  className="px-3 py-2.5 max-md:min-h-11 max-md:min-w-11 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  aria-label={t("Decrease quantity")}
                >
                  −
                </button>
                <span className="px-3 min-w-8 text-center">{quantity}</span>
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.min(maxQty, q + 1))}
                  disabled={outOfStock}
                  className="px-3 py-2.5 max-md:min-h-11 max-md:min-w-11 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  aria-label={t("Increase quantity")}
                >
                  +
                </button>
              </div>
            )}
            {primaryCtaElement("flex-1 h-12 font-semibold text-[15px] shadow-sm shadow-black/10")}
          </div>
          {cartMode !== "contact" && quantity >= orderCap && (displayStock ?? Infinity) > orderCap && (
            <p className="mt-1 text-xs text-zinc-500">
              {product.isGiftCard ? t("Maximum {n} gift cards per order", { n: orderCap }) : t("Maximum {n} per order", { n: orderCap })}
            </p>
          )}

          {/* "Buy Now Pay Later!" card, Tamara only now (Tabby has its own
              banner under the price, above). Hidden by the theme's Product page
              > "Show Buy Now Pay Later card" toggle, or when Tamara is not
              enabled + configured (tamaraKey resolves to null otherwise). */}
          {showBnplWidget && tamaraKey && shop && (
            <BnplWidgetCard tamaraPublicKey={tamaraKey} price={String(displayPrice)} />
          )}

          {cartMode !== "contact" && (
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={200}
              placeholder={t("Add a note for this item (optional)")}
              className="mt-3 w-full rounded-lg border border-stroke px-3 py-2 max-md:min-h-11 text-sm placeholder:text-zinc-400"
            />
          )}

          {!product.isGiftCard && outOfStock && (
            <NotifyMeForm productId={product.id} variantId={selectedVariant?.id} />
          )}

          {/* "You might also want" (storefront-v2 Phase 3C) — real
              isCheckoutAddon products (the same flag the checkout add-on
              popup already uses), never the product currently being
              viewed even if it's flagged as its own add-on. */}
          {addons.filter((a) => a.id !== product.id).length > 0 && (
            <div className="mt-6 pt-6 border-t border-stroke">
              <h2 className="text-base font-semibold text-product-name mb-3">{t("You might also want:")}</h2>
              <div className="space-y-2">
                {addons
                  .filter((a) => a.id !== product.id)
                  .map((addon) => {
                    const addonDiscounted = computeAutoDiscountedPrice(addon, autoDiscounts);
                    const addonPrice = addonDiscounted?.discountedPrice ?? Number(addon.price);
                    return (
                    <div key={addon.id} className="flex items-center gap-3 rounded-lg border border-stroke p-2">
                      <Link href={`${shopBasePath}/products/${addon.slug}`} className="shrink-0">
                        <StoreImage sizes="64px" maxWidth={64} src={addon.thumbnail} alt={addon.name} className="size-14 rounded-md object-cover bg-black/5" />
                      </Link>
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`${shopBasePath}/products/${addon.slug}`}
                          className="text-sm font-medium text-product-name line-clamp-1 hover:underline"
                        >
                          {addon.name}
                        </Link>
                        <p className="text-xs text-price-main mt-0.5">
                          {formatPriceAmount(addonPrice, shop?.currency)} <CurrencySymbol code={shop?.currency} />
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          defaultOutletId !== undefined &&
                          addItem(
                            { productId: addon.id, name: addon.name, price: addonPrice, thumbnail: addon.thumbnail, maxStock: addon.stockQuantity },
                            1,
                            defaultOutletId,
                          )
                        }
                        disabled={defaultOutletId === undefined}
                        className={`shrink-0 h-8 max-md:h-11 px-3 text-xs font-medium rounded-full ${storeButtonClassName(shop, "add-to-cart")}`}
                      >
                        {t("Add")}
                      </button>
                    </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* Trust row — secure checkout is a factual claim about how
              checkout works, not shop-specific policy copy; the delivery
              estimate is real shop.estimatedDeliveryTime* data or omitted
              entirely, never invented. No return/refund-policy field exists
              on Shop today, so no such badge is shown — see the Phase 2 report. */}
          <div className="mt-5 flex flex-col gap-2 text-xs text-zinc-500">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="size-3.5 shrink-0" {...iconStyleProps(shop?.iconStyle, 2)} />
              <span>{t("Secure checkout")}</span>
            </div>
            {product.isGiftCard ? (
              <div className="flex items-center gap-1.5">
                <Truck className="size-3.5 shrink-0" {...iconStyleProps(shop?.iconStyle, 2)} />
                <span>{t("Delivered by email, no shipping required")}</span>
              </div>
            ) : (
              <>
                {deliveryAvailable && (
                  <div className="flex items-center gap-1.5">
                    <Truck className="size-3.5 shrink-0" {...iconStyleProps(shop?.iconStyle, 2)} />
                    {/* The resolved delivery-time estimate is now the stock
                        + fulfillment line's job (above) — this row stays a
                        plain "delivery exists" fact so the two don't repeat
                        the same "how fast" text twice on one page. */}
                    <span>{t("Delivery available at checkout")}</span>
                  </div>
                )}
                {pickupAvailable && (
                  <div className="flex items-center gap-1.5">
                    <Store className="size-3.5 shrink-0" {...iconStyleProps(shop?.iconStyle, 2)} />
                    <span>{t("Pickup available at checkout")}</span>
                  </div>
                )}
              </>
            )}
          </div>

          {product.description && (
            <div
              className="mt-6 pt-6 border-t border-stroke text-[15px] text-zinc-600 leading-relaxed [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-product-name [&_h2]:mt-4 [&_h2]:mb-1.5 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:ps-5 [&_ul]:mb-3 [&_ol]:list-decimal [&_ol]:ps-5 [&_a]:text-accent-text [&_a]:underline"
              // Sanitized against a fixed allowlist matching exactly what
              // admin's RichTextEditor toolbar can produce — see
              // lib/sanitize-html.ts.
              dangerouslySetInnerHTML={{ __html: sanitizeDescriptionHtml(product.description) }}
            />
          )}

          <AdditionalInfoAccordion blocks={product.additionalInfo} />

          {product.showAttributes && product.attributes.length > 0 && (
            <div className="mt-6 pt-6 border-t border-stroke">
              <h2 className="text-base font-semibold text-product-name mb-2">{t("Details")}</h2>
              <dl className="text-sm divide-y divide-stroke">
                {product.attributes.map((attr) => (
                  <div key={attr.id} className="flex justify-between gap-4 py-1.5">
                    <dt className="text-zinc-500">{attr.name}</dt>
                    <dd className="text-end">{attr.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          {product.showFaqs && product.faqs.length > 0 && (
            <div className="mt-6 pt-6 border-t border-stroke">
              <h2 className="text-base font-semibold text-product-name mb-2">{t("FAQs")}</h2>
              <div className="space-y-1">
                {product.faqs.map((faq) => (
                  <details key={faq.id} className="text-sm py-1.5 max-md:py-0">
                    <summary className="font-medium max-md:py-3 cursor-pointer select-none">{faq.question}</summary>
                    <p className="mt-1.5 text-zinc-600">{faq.answer}</p>
                  </details>
                ))}
              </div>
            </div>
          )}
        </div>
  );

  // Breadcrumb (storefront-v2 Phase 3A) — product.collections only carries
  // {id, name} (see lib/types.ts), so the slug needed to link it comes from
  // this page's own separate collections fetch above.
  const primaryCollectionRef = product.collections[0];
  const primaryCollection = primaryCollectionRef ? collections.find((c) => c.id === primaryCollectionRef.id) : undefined;

  return (
    <StorefrontPageShell variant="wide">
      <nav aria-label={t("Breadcrumb")} className="text-xs max-md:text-sm text-zinc-500 mb-4">
        <Link href={shopBasePath || "/"} className="hover:underline">
          {t("Home")}
        </Link>
        {primaryCollection && (
          <>
            {" / "}
            <Link href={`${shopBasePath}/collections/${primaryCollection.slug}`} className="hover:underline">
              {primaryCollection.name}
            </Link>
          </>
        )}
        {" / "}
        <span>{product.name}</span>
      </nav>
      {pdpLayout === "gallery_top" ? (
        // Full-width gallery up top, details below — a genuinely different
        // component tree (single column, gallery unconstrained to half the
        // viewport width) not just a narrower grid column. See the Theme
        // Customizer v2 brief's PDP layout presets.
        <div className="flex flex-col gap-8">
          <div className="sm:max-w-2xl sm:mx-auto w-full">{galleryEl}</div>
          <div className="sm:max-w-2xl sm:mx-auto w-full">{infoColumn}</div>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 gap-10">
          {galleryEl}
          {infoColumn}
        </div>
      )}

      <RelatedProducts productSlug={product.slug} excludeProductId={product.id} outletId={defaultOutletId} />

      {/* Sticky mobile bar — mirrors the real CTA above, only shown once
          that one has scrolled out of view. */}
      {!ctaVisible && (
        <div ref={stickyBarRef} className="sm:hidden fixed bottom-[calc(var(--bottom-nav-h,0px)+var(--cookie-banner-h,0px))] inset-x-0 z-40 bg-header border-t border-stroke px-4 py-3 flex items-center gap-3 shadow-[0_-4px_16px_rgba(0,0,0,0.08)]">
          <div className="min-w-0 shrink-0 max-w-[36%]">
            <p className="text-sm text-zinc-500 truncate">{product.name}</p>
            <p className="font-semibold text-product-name">
              {autoDiscounted ? (
                <span className="text-red-600">
                  {formatPriceAmount(autoDiscounted.discountedPrice, shop?.currency)} <span className="text-xs font-normal"><CurrencySymbol code={shop?.currency} /></span>
                </span>
              ) : (
                <>
                  {formatPriceAmount(displayPrice, shop?.currency)} <span className="text-xs font-normal text-price-main"><CurrencySymbol code={shop?.currency} /></span>
                </>
              )}
            </p>
          </div>
          {primaryCtaElement("flex-1 h-11 px-1 font-semibold text-sm")}
        </div>
      )}
    </StorefrontPageShell>
  );
}
