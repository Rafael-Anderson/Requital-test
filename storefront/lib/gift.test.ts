import { beforeEach, describe, expect, it } from "vitest";
import { forgetGiftFor, methodsPaidBefore, orderAgainLines, readGiftFor, rememberGiftFor } from "./gift";
import { accountReturnPath } from "./return-path";
import type { AutoDiscount, Product } from "./types";

const product = (over: Partial<Product>) =>
  ({ id: 1, name: "Roses", price: "50", thumbnail: "r.jpg", collections: [], stockQuantity: null, hasVariants: false, variants: [], isGiftCard: false, ...over }) as Product;

describe("gift helpers", () => {
  beforeEach(() => sessionStorage.clear());

  it("keeps only methods paid before the door", () => {
    expect(methodsPaidBefore(["card_online", "cash_on_delivery", "card_on_delivery", "cash_on_pickup", "tabby"])).toEqual(["card_online", "tabby"]);
  });

  it("remembers who the visit is for, per shop", () => {
    rememberGiftFor("a", 7);
    expect(readGiftFor("a")).toBe(7);
    expect(readGiftFor("b")).toBeNull();
    forgetGiftFor("a");
    expect(readGiftFor("a")).toBeNull();
  });

  it("orders again at today's price and leaves out what cannot be bought", () => {
    const last = {
      outletId: 3,
      items: [
        { productId: 1, variantId: null, quantity: 2 },
        { productId: 2, variantId: 20, quantity: 1 },
        { productId: 2, variantId: 99, quantity: 1 },
        { productId: 3, variantId: null, quantity: 1 },
        { productId: 4, variantId: null, quantity: 1 },
        { productId: 5, variantId: null, quantity: 1 },
      ],
      products: [
        product({ id: 1 }),
        product({ id: 2, hasVariants: true, variants: [{ id: 20, price: "80", label: "Large", stockQuantity: 4, imageUrl: null } as never] }),
        product({ id: 3, stockQuantity: 0 }),
        product({ id: 4, isGiftCard: true }),
      ],
    };
    const off = [{ type: "PERCENTAGE", value: "10", appliesTo: "SPECIFIC_PRODUCTS", productIds: [1], collectionIds: [] }] as unknown as AutoDiscount[];
    const { lines, missing } = orderAgainLines(last, off);
    expect(lines.map((l) => [l.item.productId, l.item.price, l.quantity, l.item.variantLabel])).toEqual([
      [1, 45, 2, undefined],
      [2, 80, 1, "Large"],
    ]);
    expect(missing).toBe(4);
  });
});

describe("where sign-in goes next", () => {
  it("only ever to the customer's own account", () => {
    expect(accountReturnPath("/account/recipients?gift=5")).toBe("/account/recipients?gift=5");
    expect(accountReturnPath("/account/orders")).toBe("/account/orders");
    for (const bad of [null, "", "//evil.test", "https://evil.test", "/account/../x", "/account/a?x=//evil", "/\\evil.test", "/account/orders/5\n"]) {
      expect(accountReturnPath(bad)).toBe("/account");
    }
  });
});
