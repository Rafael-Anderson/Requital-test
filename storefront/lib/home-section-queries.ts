import type { SectionSettings, ThemeSection } from "./theme-config-types";

// What each data-driven homepage section asks the API for, in ONE place so the
// server (app/[shop]/page.tsx, which fetches it into the first HTML) and the
// section itself (which reads that seed, or fetches the same thing when there
// is none) can never ask for different things. Pure: imported by a Server
// Component, so it must not live in a "use client" file.

export const DEFAULT_PRODUCT_LIMIT = 8;
const MAX_REVIEWS_DEFAULT = 6;

export function productGridQuery(settings: SectionSettings): { collectionId: number | undefined; limit: number } {
  const collectionId = typeof settings.collectionId === "number" ? settings.collectionId : undefined;
  const limit = typeof settings.productLimit === "number" && settings.productLimit > 0 ? settings.productLimit : DEFAULT_PRODUCT_LIMIT;
  return { collectionId, limit };
}

// Products are fetched per collection (or the whole catalogue) and sliced on the
// client, so the key is the collection; the seed holds the longest slice asked for.
export function productGridKey(collectionId: number | undefined): string {
  return collectionId === undefined ? "all" : String(collectionId);
}

export function resolveReviewQuery(settings: SectionSettings): { limit: number; minRating?: number } {
  const n = settings.maxItems;
  const limit = typeof n === "number" && Number.isFinite(n) ? Math.max(3, Math.min(12, Math.round(n))) : MAX_REVIEWS_DEFAULT;
  const m = settings.minRating;
  const minRating = typeof m === "number" && m >= 1 && m <= 5 ? Math.round(m) : undefined;
  return { limit, minRating };
}

export function reviewKey(q: { limit: number; minRating?: number }): string {
  return `${q.limit}:${q.minRating ?? ""}`;
}

// The visible homepage sections, in render order (SectionRenderer's own rule).
export function visibleSections(sections: ThemeSection[]): ThemeSection[] {
  return [...sections].filter((s) => s.visible).sort((a, b) => a.order - b.order);
}

// How many sections from the top render WITHOUT an entrance animation. An entrance
// starts from a hidden (opacity 0 / offset) state that only a script reveals, so on
// the first screen it holds the page's largest image invisible until hydration (LCP)
// and a slide/scale on it is the first thing a visitor sees move. "Above the fold"
// cannot be measured on the server, so: the first two sections, extended to include
// the first hero when it is the third (an announcement strip and a small band above it).
export function aboveFoldSectionCount(sections: ThemeSection[]): number {
  const visible = visibleSections(sections);
  const heroIndex = visible.findIndex((s) => s.type === "hero");
  return heroIndex === 2 ? 3 : 2;
}
