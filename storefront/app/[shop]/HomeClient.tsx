"use client";

import { useEffect, useState } from "react";
import { useShop } from "@/lib/shop-context";
import { listCollections, listProducts } from "@/lib/api";
import type { Collection, HomepageLayout, CardProduct } from "@/lib/types";
import CollectionShowcase from "@/components/CollectionShowcase";
import TemplateSections from "@/components/home-layouts/TemplateSections";
import ClassicHero from "@/components/home-layouts/ClassicHero";
import SlideshowHero, { MAX_PRODUCT_SLIDES, type BannerImageInput } from "@/components/home-layouts/SlideshowHero";
import FeaturedGrid from "@/components/home-layouts/FeaturedGrid";
import GridFirstHero from "@/components/home-layouts/GridFirstHero";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import StorefrontLoadingSkeleton from "@/components/StorefrontLoadingSkeleton";
import StorefrontErrorState from "@/components/StorefrontErrorState";
import SectionRenderer from "@/components/theme-sections/SectionRenderer";
import { pageHeadingSectionId } from "@/lib/page-heading";
import { businessName } from "@/lib/seo";

// The Home tab's hero, always shown — collection browsing lives on its own
// real /collections/[slug] pages now, so there's no "filtered view" here to
// hide it from. Dispatches on shop.homepageLayout (Advanced tab); "custom"
// (reserved for a future drag-and-drop builder, not selectable in admin
// yet) falls back to Classic rather than rendering nothing, in case it's
// ever set directly some other way — same "never render broken/unstyled"
// rule as everywhere else in Theme.
function HomepageTop({
  layout,
  bannerUrl,
  banners,
  heroText,
  products,
  collections,
}: {
  layout: HomepageLayout;
  bannerUrl: string | null;
  banners: BannerImageInput[];
  heroText: string | null;
  products: CardProduct[];
  collections: Collection[];
}) {
  if (layout === "slideshow") {
    return <SlideshowHero banners={banners} heroText={heroText} products={products} />;
  }
  if (layout === "featured_grid") {
    return <FeaturedGrid bannerUrl={bannerUrl} heroText={heroText} collections={collections} />;
  }
  if (layout === "grid_first") {
    return <GridFirstHero heroText={heroText} />;
  }
  return <ClassicHero bannerUrl={bannerUrl} heroText={heroText} />;
}

function HomeContent() {
  const { shopSlug, shop, outlets, loading: shopLoading, error: shopError, themeConfig } = useShop();
  const [products, setProducts] = useState<CardProduct[] | null>(null);
  const [collections, setCollections] = useState<Collection[]>([]);

  // Stock is per-outlet — for browsing, before the customer has picked a
  // fulfillment method, we show stock against the shop's first outlet as a
  // reasonable default (most shops have exactly one). Multi-outlet shops
  // get an accurate re-check once an outlet is actually chosen at checkout.
  const defaultOutletId = outlets[0]?.id;
  const layout = shop?.homepageLayout ?? "classic";
  const homeTabMode = shop?.homeTabMode ?? "templates";

  // Unfiltered — collection filtering now lives on its own real
  // /collections/[slug] pages (see CollectionNav/CollectionShowcase),
  // fetched here only for the hero components that want a product-thumbnail
  // fallback (SlideshowHero) or the featured_grid tile set (FeaturedGrid).
  useEffect(() => {
    // Unused by a themed shop (SectionRenderer's own sections fetch what
    // they need) — skipped so a shop that published a new-system theme
    // doesn't pay for a legacy fetch nothing reads.
    if (shopLoading || themeConfig) return;
    listProducts(shopSlug, defaultOutletId, undefined, undefined, undefined, undefined, MAX_PRODUCT_SLIDES)
      .then(setProducts)
      .catch(() => setProducts([]));
  }, [shopSlug, defaultOutletId, shopLoading, themeConfig]);

  // Featured Grid needs collections for its own tile set; 'collections'
  // Home tab mode needs them for CollectionShowcase, which fetches its own
  // copy independently either way (same "components fetch what they need"
  // pattern used throughout this app) — this effect only covers Featured
  // Grid's need.
  useEffect(() => {
    if (shopLoading || themeConfig || layout !== "featured_grid") return;
    listCollections(shopSlug)
      .then(setCollections)
      .catch(() => setCollections([]));
  }, [shopSlug, layout, shopLoading, themeConfig]);

  if (shopError) return <StorefrontErrorState variant="error" />;
  if (shopLoading) return <StorefrontLoadingSkeleton />;

  // New visual theme builder's homepage body, checked first — supersedes
  // the entire legacy homepage (hero + CollectionShowcase/
  // TemplateSections) when the shop has a published new-system theme.
  // Header/Footer are handled independently by TopBar.tsx/Footer.tsx, not
  // here. Falls through to the unchanged legacy dispatch below when
  // themeConfig is null.
  if (themeConfig) {
    return (
      <>
        {/* No Hero heading on this page: the page still needs its one <h1>. */}
        {!pageHeadingSectionId(themeConfig.sections) && shop && <h1 className="sr-only">{businessName(shop)}</h1>}
        <SectionRenderer sections={themeConfig.sections} />
        <div id="shop" />
      </>
    );
  }

  // Only the layouts that draw products/collections wait for them. Classic and Grid first
  // need nothing but the shop, so they render in the server HTML (a crawler sees the hero).
  if (products === null && (layout === "slideshow" || layout === "featured_grid")) return <StorefrontLoadingSkeleton />;

  // Only "classic" and "slideshow" are a genuine image/banner hero — those
  // render full-bleed, edge to edge, outside the page's own width cap (see
  // StorefrontPageShell). "featured_grid"'s collection-tile grid and
  // "grid_first"'s plain title bar read better contained at page width, so
  // HomepageTop for those two stays inside the shell below instead — same
  // component, same props, just placed in a different spot. 'custom' falls
  // back to ClassicHero internally (see HomepageTop), so it gets the same
  // full-bleed treatment as 'classic' since that's genuinely what renders.
  const fullBleedHero = layout === "classic" || layout === "slideshow" || layout === "custom";
  const heroNode = (
    <HomepageTop
      layout={layout}
      bannerUrl={shop?.bannerUrl ?? null}
      banners={shop?.banners ?? []}
      heroText={shop?.heroText ?? null}
      products={products ?? []}
      collections={collections}
    />
  );

  // Classic (and custom, which falls back to it) shows the shop name as an <h1>
  // only without a banner or hero text; Grid first always does. Every other
  // layout gets a visually hidden <h1>, so the page has exactly one.
  const layoutHasH1 =
    layout === "grid_first" || ((layout === "classic" || layout === "custom") && !shop?.bannerUrl && !shop?.heroText);

  return (
    <>
      {!layoutHasH1 && shop && <h1 className="sr-only">{businessName(shop)}</h1>}
      {fullBleedHero && heroNode}
      <StorefrontPageShell variant="wide">
        {!fullBleedHero && heroNode}
        {/* Anchor target for the fallback hero's "Shop now" CTA (see
            ClassicHero.tsx) — harmless no-op on every other layout/state. */}
        <div id="shop" />
      </StorefrontPageShell>
      <StorefrontPageShell variant="wide">
        {homeTabMode === "collections" ? <CollectionShowcase /> : <TemplateSections />}
      </StorefrontPageShell>
    </>
  );
}

// No Suspense boundary of its own: nothing here suspends, and under the server
// page (page.tsx) a boundary only streamed the loading skeleton into the HTML
// ahead of the real content (a crawler and the first paint saw the skeleton).
export default function HomeClient() {
  return <HomeContent />;
}
