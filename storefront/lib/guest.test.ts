import { describe, expect, it } from "vitest";
import { addLine, addUp, fromPrice, orderBody, type GuestLine, type GuestProduct } from "./guest";

const line = (more: Partial<GuestLine> = {}): GuestLine => ({ key: "a", productId: 1, name: "Soup", about: [], picks: [], each: 20, quantity: 1, ...more });

describe("a guest's order", () => {
  it("adds up without losing a fils", () => {
    expect(addUp([{ price: "0.10", quantity: 1 }, { price: "0.20", quantity: 1 }], "AED")).toBe(0.3);
    expect(addUp([{ price: "1.255", quantity: 3 }], "KWD")).toBe(3.765);
  });
  it("puts the same thing on one line, but not with another note", () => {
    expect(addLine([line()], line({ key: "b", quantity: 2 }))).toEqual([line({ quantity: 3 })]);
    expect(addLine([line()], line({ key: "b", note: "No salt" }))).toHaveLength(2);
    expect(addLine([line({ quantity: 19 })], line({ quantity: 5 }))[0].quantity).toBe(20);
  });
  it("sends what the server needs and nothing it decides", () => {
    expect(orderBody("k", [line({ quantity: 2, picks: [{ id: 4, quantity: 1 }] })], "AED")).toEqual({ key: "k", items: [{ productId: 1, quantity: 2, picks: [{ id: 4, quantity: 1 }] }], expectedTotal: 40 });
  });
  it("shows the lowest price of the sizes", () => {
    const v = (id: number, price: string) => ({ id, label: "x", price, wasPrice: null, soldOut: false });
    expect(fromPrice({ price: null, variants: [v(1, "30.00"), v(2, "9.50")] } as GuestProduct)).toEqual({ price: "9.50", more: true });
  });
});
