import { describe, expect, it } from "vitest";
import { tamaraWidgetPublicKey } from "./bnpl-widgets";

const inStockProduct = { isGiftCard: false };
const giftCardProduct = { isGiftCard: true };

describe("tamaraWidgetPublicKey", () => {
  it("returns null when the shop has no Tamara public key configured", () => {
    expect(tamaraWidgetPublicKey(inStockProduct, { tamaraPublicKey: null })).toBeNull();
  });

  it("returns the key when configured", () => {
    expect(tamaraWidgetPublicKey(inStockProduct, { tamaraPublicKey: "pk_live_456" })).toBe("pk_live_456");
  });

  it("returns null for a gift card even when configured", () => {
    expect(tamaraWidgetPublicKey(giftCardProduct, { tamaraPublicKey: "pk_live_456" })).toBeNull();
  });
});
