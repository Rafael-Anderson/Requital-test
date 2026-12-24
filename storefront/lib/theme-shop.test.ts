import { describe, expect, it } from "vitest";
import { applyThemeToShop } from "./theme-shop";
import { headerOverlay } from "./header-overlay";
import type { Shop } from "./types";
import type { ThemeConfig } from "./theme-config-types";

const shop = { buttonRadius: "pill", buttonFill: "outline", iconStyle: "solid", cartLayout: "drawer", pdpLayout: "gallery_top" } as Shop;
const theme = (g: object) => ({ globalSettings: g }) as unknown as ThemeConfig;

describe("applyThemeToShop", () => {
  it("leaves a shop alone when its theme was saved before the theme had these settings", () => {
    expect(applyThemeToShop(shop, null)).toBe(shop);
    expect(applyThemeToShop(shop, theme({ buttons: { primary: {} }, icons: { stroke: "thin" }, cart: {}, productPage: {} }))).toBe(shop);
    expect(applyThemeToShop(null, theme({ buttons: { shape: "sharp" } }))).toBeNull();
  });

  it("uses each value the theme has, one by one", () => {
    expect(applyThemeToShop(shop, theme({ buttons: { shape: "sharp" } }))).toEqual({ ...shop, buttonRadius: "sharp" });
    expect(
      applyThemeToShop(
        shop,
        theme({ buttons: { fill: "solid" }, icons: { style: "outline" }, cart: { layout: "full_page" }, productPage: { layout: "gallery_left" } }),
      ),
    ).toEqual({ buttonRadius: "pill", buttonFill: "solid", iconStyle: "outline", cartLayout: "full_page", pdpLayout: "gallery_left" });
  });
});

describe("headerOverlay", () => {
  const seeThrough = { overlayHero: true, transparentOnHero: true, scrollBehavior: "reveal-on-hero" };
  const hero = (settings: object = {}, order = 0) => ({ id: "h", type: "hero", visible: true, order, settings, blocks: [] });
  const make = (settings: object, sections: object[]) => ({ header: { settings, blocks: [] }, sections }) as unknown as ThemeConfig;

  it("lies over a full-width hero that opens the homepage", () => {
    expect(headerOverlay(make(seeThrough, [hero()]), true)).toEqual({ active: true, light: false });
    const photo = { bannerImages: [{ url: "/a.jpg" }], textTone: "light" };
    expect(headerOverlay(make(seeThrough, [hero(photo)]), true)).toEqual({ active: true, light: true });
  });

  it("stays an ordinary header everywhere else", () => {
    const off = { active: false, light: false };
    expect(headerOverlay(null, true)).toEqual(off);
    expect(headerOverlay(make(seeThrough, [hero()]), false)).toEqual(off);
    expect(headerOverlay(make(seeThrough, [hero({ heroLayout: "inset" })]), true)).toEqual(off);
    expect(headerOverlay(make(seeThrough, [hero({ visibility: "mobile" })]), true)).toEqual(off);
    expect(headerOverlay(make(seeThrough, [hero({}, 1), { ...hero(), type: "rich_text" }]), true)).toEqual(off);
    // Saved before this existed: published looks do not change.
    expect(headerOverlay(make({ transparentOnHero: true, scrollBehavior: "reveal-on-hero" }, [hero()]), true)).toEqual(off);
  });
});
