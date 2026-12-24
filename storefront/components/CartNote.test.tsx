import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import CartNote from "./CartNote";

afterEach(cleanup);
const setNote = vi.fn();
let cart: Record<string, unknown> | undefined;
vi.mock("@/lib/cart", () => ({ MAX_CART_NOTE: 500, useCart: () => ({ note: "", setNote }) }));
vi.mock("@/lib/shop-context", () => ({ useShop: () => ({ themeConfig: cart && { globalSettings: { cart } } }) }));

it("is off without a theme, and for the old allowNote value that never did anything", () => {
  cart = undefined;
  const { container, rerender } = render(<CartNote />);
  expect(container).toBeEmptyDOMElement();
  cart = { allowNote: true };
  rerender(<CartNote />);
  expect(container).toBeEmptyDOMElement();
});

it("keeps what the shopper types with the cart once it is on", () => {
  cart = { orderNote: true };
  render(<CartNote />);
  const box = screen.getByLabelText("Note for the shop (optional)");
  expect(box).toHaveAttribute("maxlength", "500");
  fireEvent.change(box, { target: { value: "No lilies" } });
  expect(setNote).toHaveBeenCalledWith("No lilies");
});
