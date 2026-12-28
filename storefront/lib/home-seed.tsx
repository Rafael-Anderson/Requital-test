"use client";

import { createContext, useContext } from "react";
import type { Collection, FeaturedReview, CardProduct, RatingSummary } from "./types";

// What the home page's Server Component (app/[shop]/page.tsx) already fetched
// for the published homepage's data-driven sections: the collections, each
// product grid's products (keyed by lib/home-section-queries.ts's
// productGridKey, fetched for `outletId`, the same first outlet the section
// uses) and the featured reviews (keyed by reviewKey). Those sections used to
// fetch in the browser and start at 0px tall, so the moment the data arrived
// they grew and pushed everything below them down (desktop CLS 0.46 on a shop
// home). A missing part means that fetch failed: the section fetches it itself,
// as before. No provider (tests, the theme builder) = no seed.
export interface HomeSeed {
  outletId: number | undefined;
  collections?: Collection[];
  products: Record<string, CardProduct[]>;
  reviews: Record<string, FeaturedReview[]>;
  // Absent when no section shows it; null when nobody has rated yet.
  rating?: RatingSummary | null;
}

const HomeSeedContext = createContext<HomeSeed | null>(null);

export function HomeSeedProvider({ value, children }: { value: HomeSeed | null; children: React.ReactNode }) {
  return <HomeSeedContext.Provider value={value}>{children}</HomeSeedContext.Provider>;
}

export function useHomeSeed(): HomeSeed | null {
  return useContext(HomeSeedContext);
}
