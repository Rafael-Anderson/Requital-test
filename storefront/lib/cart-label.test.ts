import { describe, expect, it } from "vitest";
import { cartIconLabel } from "./cart-label";

describe("cartIconLabel", () => {
  it("names the link or drawer button, with the count when there is one", () => {
    expect(cartIconLabel(0, false)).toBe("Cart");
    expect(cartIconLabel(1, false)).toBe("Cart, 1 item");
    expect(cartIconLabel(3, true)).toBe("Open cart, 3 items");
  });
});
