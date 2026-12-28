import { getRatingSummary, getThemeConfig, listCollections, listFeaturedReviews, listOutlets, listProducts } from "./api";
import type { HomeSeed } from "./home-seed";
import type { CardProduct, FeaturedReview, RatingSummary } from "./types";
import type { ThemeConfig } from "./theme-config-types";
import { productGridKey, productGridQuery, resolveReviewQuery, reviewKey, visibleSections } from "./home-section-queries";

// Server side of lib/home-seed.tsx. Makes exactly the requests the sections
// would make in the browser (published theme, first outlet, no preview token),
// each one allowed to fail on its own. null = no published Sections theme or
// the theme/outlets could not be read; the page then behaves as before.
export async function buildHomeSeed(shopSlug: string): Promise<HomeSeed | null> {
  const [themeConfig, outlets] = await Promise.all([
    getThemeConfig(shopSlug, { preview: false }).catch(() => undefined),
    listOutlets(shopSlug).catch(() => undefined),
  ]);
  if (!themeConfig || !outlets) return null;
  return fetchHomeSeed(shopSlug, themeConfig, outlets[0]?.id, {
    listCollections: (s) => listCollections(s),
    listProducts: (s, o, c, limit) => listProducts(s, o, c, undefined, undefined, undefined, limit),
    listFeaturedReviews: (s, q) => listFeaturedReviews(s, q),
    getRatingSummary: (s) => getRatingSummary(s),
  });
}

export interface HomeSeedFetchers {
  listCollections: (shopSlug: string) => Promise<HomeSeed["collections"]>;
  listProducts: (shopSlug: string, outletId: number | undefined, collectionId: number | undefined, limit: number) => Promise<CardProduct[]>;
  listFeaturedReviews: (shopSlug: string, q: { limit: number; minRating?: number }) => Promise<FeaturedReview[]>;
  getRatingSummary?: (shopSlug: string) => Promise<{ summary: RatingSummary | null }>;
}

// Pure apart from the injected fetchers, so it is unit-tested without a server.
export async function fetchHomeSeed(
  shopSlug: string,
  themeConfig: ThemeConfig,
  outletId: number | undefined,
  api: HomeSeedFetchers,
): Promise<HomeSeed> {
  const sections = visibleSections(themeConfig.sections ?? []);
  const needsCollections = sections.some(
    (s) => s.type === "featured_collections" || (s.type === "product_grid" && productGridQuery(s.settings).collectionId !== undefined),
  );
  // One request per collection, sliced to the longest grid that shows it.
  const grids = new Map<string, { collectionId: number | undefined; limit: number }>();
  for (const s of sections) {
    if (s.type !== "product_grid") continue;
    const q = productGridQuery(s.settings);
    const key = productGridKey(q.collectionId);
    grids.set(key, { collectionId: q.collectionId, limit: Math.max(q.limit, grids.get(key)?.limit ?? 0) });
  }
  const reviewQueries = new Map<string, { limit: number; minRating?: number }>();
  for (const s of sections) {
    if (s.type !== "testimonials") continue;
    const q = resolveReviewQuery(s.settings);
    reviewQueries.set(reviewKey(q), q);
  }

  const wantsRating = sections.some((s) => s.blocks?.some((b) => b.type === "rating_badge" && b.visible));

  const [collections, productEntries, reviewEntries, rating] = await Promise.all([
    needsCollections ? api.listCollections(shopSlug).catch(() => undefined) : Promise.resolve(undefined),
    Promise.all(
      [...grids].map(async ([key, q]) => {
        const list = await api.listProducts(shopSlug, outletId, q.collectionId, q.limit).catch(() => null);
        return list ? ([key, list.slice(0, q.limit)] as const) : null;
      }),
    ),
    Promise.all(
      [...reviewQueries].map(async ([key, q]) => {
        const list = await api.listFeaturedReviews(shopSlug, q).catch(() => null);
        return Array.isArray(list) ? ([key, list] as const) : null;
      }),
    ),
    wantsRating && api.getRatingSummary ? api.getRatingSummary(shopSlug).catch(() => undefined) : Promise.resolve(undefined),
  ]);

  return {
    outletId,
    ...(collections ? { collections } : {}),
    products: Object.fromEntries(productEntries.filter((e) => e !== null)),
    reviews: Object.fromEntries(reviewEntries.filter((e) => e !== null)),
    ...(rating ? { rating: rating.summary } : {}),
  };
}
