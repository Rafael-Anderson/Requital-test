import { describe, expect, it } from "vitest";
import { optionSwatches } from "./swatches";
import type { Product } from "./types";

const value = (id: number, color: string | null = null) => ({ id, value: `v${id}`, order: 0, color });
const variant = (a: number, b: number | null, imageUrl: string | null) => ({ optionValue1Id: a, optionValue2Id: b, optionValue3Id: null, imageUrl });
const product = (options: unknown[], variants: unknown[]) => ({ options, variants }) as unknown as Product;

describe("optionSwatches", () => {
  it("uses the colour the merchant chose, and leaves a value without one as words", () => {
    const p = product([{ values: [value(1, "#cc0000"), value(2)] }], [variant(1, null, null), variant(2, null, null)]);
    expect([...optionSwatches(p, 0)]).toEqual([[1, { color: "#cc0000" }]]);
  });

  it("uses photos only for the option they tell apart", () => {
    // Colour (1, 2) x Size (3, 4): the photo follows the colour.
    const p = product(
      [{ values: [value(1), value(2)] }, { values: [value(3), value(4)] }],
      [variant(1, 3, "red.jpg"), variant(1, 4, "red.jpg"), variant(2, 3, "blue.jpg"), variant(2, 4, "blue.jpg")],
    );
    expect([...optionSwatches(p, 0)]).toEqual([
      [1, { image: "red.jpg" }],
      [2, { image: "blue.jpg" }],
    ]);
    expect(optionSwatches(p, 1).size).toBe(0);
  });

  it("shows no photos when one is missing or shared", () => {
    const options = [{ values: [value(1), value(2)] }];
    expect(optionSwatches(product(options, [variant(1, null, "a.jpg"), variant(2, null, null)]), 0).size).toBe(0);
    expect(optionSwatches(product(options, [variant(1, null, "a.jpg"), variant(2, null, "a.jpg")]), 0).size).toBe(0);
  });
});
