import HomeClient from "./HomeClient";
import { HomeSeedProvider } from "@/lib/home-seed";
import { buildHomeSeed } from "@/lib/home-seed-server";

// The home page's data-driven sections (featured collections, product grids,
// reviews) are fetched here, on the server, so they are in the first HTML: see
// lib/home-seed.tsx. The page itself stays the client component it was.
export default async function HomePage({ params }: { params: Promise<{ shop: string }> }) {
  const { shop: shopSlug } = await params;
  const seed = await buildHomeSeed(shopSlug).catch(() => null);
  return (
    <HomeSeedProvider value={seed}>
      <HomeClient />
    </HomeSeedProvider>
  );
}
