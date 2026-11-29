import { describe, expect, it } from "vitest";
import { meaningfulVariantLabel, orderItemName } from "./variant-label";

describe("meaningfulVariantLabel", () => {
  it.each([
    ["empty", "Roses", "", null],
    ["null", "Roses", null, null],
    ["whitespace only", "Roses", "   ", null],
    ["equals the product name", "Selling Plans Ski Wax", "Selling Plans Ski Wax", null],
    ["equals, different case and spaces", "Selling Plans Ski Wax", "  selling plans SKI wax ", null],
    ["Shopify's Default Title", "Roses", "Default Title", null],
    ["Default Title in another case", "Roses", "DEFAULT TITLE", null],
    ["a real variant", "Roses", "Red / Large", "Red / Large"],
    ["a real variant is trimmed", "Roses", " Red ", "Red"],
    ["contains the product name but is longer", "Roses", "Roses - 12 stems", "Roses - 12 stems"],
  ])("%s", (_name, product, variant, want) => {
    expect(meaningfulVariantLabel(product, variant)).toBe(want);
  });
});

describe("orderItemName", () => {
  it("shows a real variant and hides a redundant one", () => {
    expect(orderItemName({ productName: "Roses", variantLabel: "Red" })).toBe("Roses · Red");
    expect(orderItemName({ productName: "Selling Plans Ski Wax", variantLabel: "Selling Plans Ski Wax" })).toBe("Selling Plans Ski Wax");
    expect(orderItemName({ productName: "Ski Wax", variantLabel: "Default Title" })).toBe("Ski Wax");
    expect(orderItemName({ productName: "Ski Wax", variantLabel: "" })).toBe("Ski Wax");
    expect(orderItemName({ productName: "Ski Wax", variantLabel: null })).toBe("Ski Wax");
  });
});
