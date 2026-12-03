"use client";

import { createContext, useContext } from "react";
import type { getCollectionBySlug } from "@/lib/api";

// The collection the server layout already fetched (same request the page makes:
// first outlet, no preview token), handed to the client page so its products are
// in the first HTML instead of arriving after hydration and pushing the footer
// down. No provider (tests, a failed fetch) = the page fetches as before.
export type CollectionSeed = {
  collection: Awaited<ReturnType<typeof getCollectionBySlug>>;
  outletId: number | undefined;
};

const SeedContext = createContext<CollectionSeed | null>(null);

export function CollectionSeedProvider({ value, children }: { value: CollectionSeed | null; children: React.ReactNode }) {
  return <SeedContext.Provider value={value}>{children}</SeedContext.Provider>;
}

export function useCollectionSeed(): CollectionSeed | null {
  return useContext(SeedContext);
}
