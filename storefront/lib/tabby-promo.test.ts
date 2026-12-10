import { describe, expect, it } from "vitest";
import { tabbyLang, tabbyPrice, tabbyPromoConfig, tabbyPromoContainerId } from "./tabby-promo";

const SHOP = {
  currency: "aed",
  tabbyPublicKey: " pk_1 ",
  tabbyMerchantCode: "mc_1",
  tabbyPromoOnProduct: true,
  tabbyPromoOnCart: false,
};

describe("tabby-promo", () => {
  it("formats the price with two decimals, null for nothing usable", () => {
    expect(tabbyPrice(2000)).toBe("2000.00");
    expect(tabbyPrice("12.345")).toBe("12.35");
    expect(tabbyPrice(0)).toBeNull();
    expect(tabbyPrice(-5)).toBeNull();
    expect(tabbyPrice("abc")).toBeNull();
    expect(tabbyPrice(null)).toBeNull();
  });

  it("maps the page language to en or ar", () => {
    expect(tabbyLang("ar-AE")).toBe("ar");
    expect(tabbyLang("en")).toBe("en");
    expect(tabbyLang(undefined)).toBe("en");
  });

  it("never names the container like a Tabby component", () => {
    for (const s of ["product", "cart"] as const) {
      expect(["TabbyPromo", "TabbyCard"]).not.toContain(tabbyPromoContainerId(s));
    }
  });

  it("builds the config only for AED and SAR, uppercased", () => {
    expect(tabbyPromoConfig(SHOP, { source: "product", amount: 10 })).toMatchObject({ currency: "AED", publicKey: "pk_1" });
    expect(tabbyPromoConfig({ ...SHOP, currency: "SAR" }, { source: "product", amount: 10 })?.currency).toBe("SAR");
    expect(tabbyPromoConfig({ ...SHOP, currency: "USD" }, { source: "product", amount: 10 })).toBeNull();
  });

  it("follows the per-page switches", () => {
    expect(tabbyPromoConfig(SHOP, { source: "cart", amount: 10 })).toBeNull();
    expect(tabbyPromoConfig({ ...SHOP, tabbyPromoOnProduct: undefined }, { source: "product", amount: 10 })).toBeNull();
  });
});
