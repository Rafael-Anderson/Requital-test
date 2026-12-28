import { describe, expect, it, vi } from "vitest";
import { fetchHomeSeed } from "./home-seed-server";
import type { ThemeConfig } from "./theme-config-types";
import type { Product } from "./types";

const products = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1 }) as unknown as Product);
const theme = (sections: { type: string; settings?: Record<string, unknown>; visible?: boolean }[]) =>
  ({
    sections: sections.map((s, i) => ({ id: `s${i}`, type: s.type, order: i, visible: s.visible ?? true, settings: s.settings ?? {}, blocks: [] })),
  }) as unknown as ThemeConfig;

describe("fetchHomeSeed", () => {
  it("asks for exactly what the visible sections need, one request per collection, longest slice", async () => {
    const api = {
      listCollections: vi.fn().mockResolvedValue([{ id: 1 }]),
      listProducts: vi.fn().mockResolvedValue(products(20)),
      listFeaturedReviews: vi.fn().mockResolvedValue([{ name: "A" }]),
    };
    const seed = await fetchHomeSeed(
      "rose",
      theme([
        { type: "featured_collections" },
        { type: "product_grid", settings: { collectionId: 7, productLimit: 4 } },
        { type: "product_grid", settings: { collectionId: 7, productLimit: 10 } },
        { type: "product_grid" },
        { type: "testimonials", settings: { maxItems: 3 } },
        { type: "product_grid", settings: { collectionId: 9 }, visible: false },
      ]),
      5,
      api,
    );
    expect(api.listCollections).toHaveBeenCalledTimes(1);
    expect(api.listProducts.mock.calls).toEqual([
      ["rose", 5, 7, 10],
      ["rose", 5, undefined, 8],
    ]);
    expect(seed.products["7"]).toHaveLength(10);
    expect(seed.products.all).toHaveLength(8);
    expect(seed.products["9"]).toBeUndefined();
    expect(seed.reviews["3:"]).toEqual([{ name: "A" }]);
    expect(seed.outletId).toBe(5);
  });

  it("a failed request leaves only that part out (the section then fetches it itself)", async () => {
    const api = {
      listCollections: vi.fn().mockRejectedValue(new Error("down")),
      listProducts: vi.fn().mockRejectedValue(new Error("down")),
      listFeaturedReviews: vi.fn().mockResolvedValue([]),
    };
    const seed = await fetchHomeSeed("rose", theme([{ type: "featured_collections" }, { type: "product_grid" }, { type: "testimonials" }]), 1, api);
    expect(seed.collections).toBeUndefined();
    expect(seed.products).toEqual({});
    expect(seed.reviews["6:"]).toEqual([]);
  });

  it("a homepage with no data-driven section fetches nothing", async () => {
    const api = { listCollections: vi.fn(), listProducts: vi.fn(), listFeaturedReviews: vi.fn() };
    await fetchHomeSeed("rose", theme([{ type: "hero" }, { type: "rich_text" }]), 1, api);
    expect(api.listCollections).not.toHaveBeenCalled();
    expect(api.listProducts).not.toHaveBeenCalled();
    expect(api.listFeaturedReviews).not.toHaveBeenCalled();
  });
});
