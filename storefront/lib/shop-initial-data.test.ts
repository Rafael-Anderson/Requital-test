import { describe, expect, it } from "vitest";
import { buildShopInitialData } from "./shop-initial-data";
import type { Collection, MenuItem, Outlet, Shop } from "./types";
import type { ThemeConfig } from "./theme-config-types";

const shop = (published: boolean) => ({ id: 1, published }) as unknown as Shop;
const outlets = [{ id: 7 }] as unknown as Outlet[];
const theme = { sections: [] } as unknown as ThemeConfig;

describe("buildShopInitialData", () => {
  it("seeds a published shop with its theme and outlets", () => {
    expect(buildShopInitialData("s", shop(true), theme, outlets)).toEqual({ shopSlug: "s", shop: shop(true), outlets, themeConfig: theme });
  });

  it("treats 'no published theme' (null) as a real answer, not as missing", () => {
    expect(buildShopInitialData("s", shop(true), null, outlets)?.themeConfig).toBeNull();
  });

  it("never seeds an unpublished shop (its reads need a preview token a layout cannot see)", () => {
    expect(buildShopInitialData("s", shop(false), theme, outlets)).toBeUndefined();
  });

  it("withholds the seed when either fetch failed, so the client fetches as it always did", () => {
    expect(buildShopInitialData("s", shop(true), undefined, outlets)).toBeUndefined();
    expect(buildShopInitialData("s", shop(true), theme, undefined)).toBeUndefined();
  });

  it("carries the header nav (menu and top-level collections) when those fetches answered", () => {
    const menu = [{ id: 1 }] as unknown as MenuItem[];
    const collections = [
      { id: 1, parentCollectionId: null },
      { id: 2, parentCollectionId: 1 },
    ] as unknown as Collection[];
    const seed = buildShopInitialData("s", shop(true), theme, outlets, { menu, collections });
    expect(seed?.menu).toBe(menu);
    expect(seed?.topCollections?.map((c) => c.id)).toEqual([1]);
    // A failed nav fetch leaves it out (the component fetches it itself).
    expect(buildShopInitialData("s", shop(true), theme, outlets, {})).not.toHaveProperty("menu");
  });
});
