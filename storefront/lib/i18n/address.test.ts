import { describe, expect, it } from "vitest";
import { basePathOf, behindArabic, homeLanguage, inLanguage, otherLanguagePath, readShopParam, shopParam } from "./address";

describe("the address of a page in two languages", () => {
  it("is the same path, behind /ar in Arabic", () => {
    expect(inLanguage("/products/rose", "ar")).toBe("/ar/products/rose");
    expect(inLanguage("/", "ar")).toBe("/ar");
    expect(inLanguage("/products/rose", "en")).toBe("/products/rose");
    expect(behindArabic("/ar/products/rose")).toBe("/products/rose");
    expect(behindArabic("/ar")).toBe("/");
    // A page whose name only starts with "ar" is no Arabic page.
    expect(behindArabic("/arabian-roses")).toBeNull();
  });

  it("carries the language to the page in the shop's own segment", () => {
    expect(readShopParam(shopParam("rosie", "ar"))).toEqual({ shopSlug: "rosie", language: "ar" });
    expect(readShopParam("rosie%7Ear")).toEqual({ shopSlug: "rosie", language: "ar" });
    expect(readShopParam("rosie")).toEqual({ shopSlug: "rosie", language: "en" });
  });

  it.each([
    // [address, the shop's base path, wanted language, answer]
    ["/products/rose", "", "ar", "/ar/products/rose"],
    ["/ar/products/rose", "/ar", "en", "/products/rose"],
    ["/", "", "ar", "/ar"],
    ["/ar", "/ar", "en", "/"],
    ["/rosie/cart", "/rosie", "ar", "/rosie/ar/cart"],
    ["/rosie/ar", "/rosie/ar", "en", "/rosie"],
  ] as const)("switches %s to the same page", (path, base, to, answer) => {
    expect(otherLanguagePath(path, base, to)).toBe(answer);
  });

  it("knows what stands before every link", () => {
    expect(basePathOf("/products/x", "rosie", "en")).toBe("");
    expect(basePathOf("/ar/products/x", "rosie", "ar")).toBe("/ar");
    expect(basePathOf("/rosie/ar/products/x", "rosie", "ar")).toBe("/rosie/ar");
  });

  it("opens home in the language chosen before, else the shop's first, and never moves a crawler", () => {
    const phone = "Mozilla/5.0 (iPhone)";
    expect(homeLanguage({ chosen: undefined, arabicFirst: true, userAgent: phone })).toBe("ar");
    expect(homeLanguage({ chosen: "en", arabicFirst: true, userAgent: phone })).toBe("en");
    expect(homeLanguage({ chosen: "ar", arabicFirst: false, userAgent: phone })).toBe("ar");
    expect(homeLanguage({ chosen: undefined, arabicFirst: false, userAgent: phone })).toBe("en");
    expect(homeLanguage({ chosen: "ar", arabicFirst: true, userAgent: "Googlebot/2.1" })).toBe("en");
  });
});
