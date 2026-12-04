import { describe, expect, it } from "vitest";
import { aboveFoldSectionCount, productGridKey, productGridQuery, resolveReviewQuery, reviewKey } from "./home-section-queries";
import type { SectionSettings, ThemeSection } from "./theme-config-types";

const sec = (id: string, type: string, order: number, visible = true) =>
  ({ id, type, order, visible, settings: {}, blocks: [] }) as unknown as ThemeSection;

describe("aboveFoldSectionCount", () => {
  it("is the first two sections", () => {
    expect(aboveFoldSectionCount([sec("h", "hero", 0), sec("f", "featured_collections", 1), sec("p", "product_grid", 2)])).toBe(2);
  });
  it("reaches a hero that is third (announcement strip and a small band above it)", () => {
    expect(aboveFoldSectionCount([sec("a", "announcement_bar", 0), sec("t", "trust_bar", 1), sec("h", "hero", 2)])).toBe(3);
  });
  it("counts visible sections in render order only", () => {
    expect(aboveFoldSectionCount([sec("h", "hero", 5), sec("x", "rich_text", 0, false), sec("a", "announcement_bar", 1), sec("t", "trust_bar", 2)])).toBe(3);
  });
});

describe("section queries shared by the server seed and the sections", () => {
  it("product grid: collection and limit, default 8", () => {
    expect(productGridQuery({} as SectionSettings)).toEqual({ collectionId: undefined, limit: 8 });
    expect(productGridQuery({ collectionId: 4, productLimit: 3 } as unknown as SectionSettings)).toEqual({ collectionId: 4, limit: 3 });
    expect(productGridKey(undefined)).toBe("all");
    expect(productGridKey(4)).toBe("4");
  });
  it("reviews: clamped limit and rating", () => {
    expect(reviewKey(resolveReviewQuery({ maxItems: 99, minRating: 4 } as unknown as SectionSettings))).toBe("12:4");
    expect(reviewKey(resolveReviewQuery({} as SectionSettings))).toBe("6:");
  });
});
