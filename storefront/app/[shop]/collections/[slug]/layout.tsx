import type { Metadata } from "next";
import { getCollectionBySlug, getShop, listOutlets } from "@/lib/api";
import { CollectionSeedProvider, type CollectionSeed } from "./collection-seed";
import { buildCollectionMetadata, canonicalUrlFor } from "@/lib/seo";
import { breadcrumbJsonLd } from "@/lib/structured-data";
import JsonLd from "@/components/JsonLd";
import RenderWhenShopLoaded from "@/components/RenderWhenShopLoaded";
import { notFoundIfMissing } from "@/lib/not-found-gate";

// Collection pages had no generateMetadata at all: every one of them
// inherited the shop-level title from [shop]/layout.tsx, so a shop's
// collections were indistinguishable in search results and none carried a
// canonical URL. Same Server-Component-wrapping-a-client-page split the PDP
// already uses (page.tsx is "use client" for the filter UI).
export async function generateMetadata({
  params,
}: {
  params: Promise<{ shop: string; slug: string }>;
}): Promise<Metadata> {
  const { shop: shopSlug, slug } = await params;
  try {
    const [collection, shop] = await Promise.all([
      getCollectionBySlug(shopSlug, slug),
      getShop(shopSlug),
    ]);
    return buildCollectionMetadata(shop, collection);
  } catch {
    // Unknown slug or unreachable shop - the page body renders its own empty
    // state; metadata falls back rather than failing the render.
    return { title: "Collection" };
  }
}

export default async function CollectionLayout({
  params,
  children,
}: {
  params: Promise<{ shop: string; slug: string }>;
  children: React.ReactNode;
}) {
  const { shop: shopSlug, slug } = await params;
  // A missing collection is a real 404 (see lib/not-found-gate.ts); the probe
  // is the same fetch collectionBreadcrumb makes below, deduped by Next.
  await notFoundIfMissing(shopSlug, () => getCollectionBySlug(shopSlug, slug));
  const [breadcrumb, seed] = await Promise.all([collectionBreadcrumb(shopSlug, slug), collectionSeed(shopSlug, slug)]);
  return (
    <>
      {breadcrumb && <JsonLd data={breadcrumb} />}
      <CollectionSeedProvider value={seed}>
        <RenderWhenShopLoaded>{children}</RenderWhenShopLoaded>
      </CollectionSeedProvider>
    </>
  );
}

// The page's own first request (first outlet, for stock), made on the server so
// the products render into the HTML. Any failure: no seed, the page fetches.
async function collectionSeed(shopSlug: string, slug: string): Promise<CollectionSeed | null> {
  try {
    const outlets = await listOutlets(shopSlug).catch(() => []);
    const outletId = outlets[0]?.id;
    return { collection: await getCollectionBySlug(shopSlug, slug, outletId), outletId };
  } catch {
    return null;
  }
}

// Home / collection, matching the trail the PDP's own breadcrumb uses for its
// middle step. Returns null on any failure - missing structured data is a
// non-event, a thrown layout is a blank page.
async function collectionBreadcrumb(shopSlug: string, slug: string) {
  try {
    const [collection, shop] = await Promise.all([
      getCollectionBySlug(shopSlug, slug),
      getShop(shopSlug),
    ]);
    const home = canonicalUrlFor(shop, "/");
    const url = canonicalUrlFor(shop, `/collections/${collection.slug}`);
    if (!home || !url) return null;
    return breadcrumbJsonLd([
      { name: "Home", url: home },
      { name: collection.name, url },
    ]);
  } catch {
    return null;
  }
}
