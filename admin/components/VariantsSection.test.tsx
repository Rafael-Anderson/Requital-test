import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Product } from "@/lib/types";

const updateProductOptions = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ updateProductOptions, resolveImageUrl: (u: string | null) => u }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => vi.fn() }));
vi.mock("@/lib/useShopCurrency", () => ({ useShopCurrency: () => "AED" }));
import VariantsSection from "./VariantsSection";

afterEach(cleanup);

const product = (name: string) =>
  ({ id: 7, options: [{ id: 1, name, order: 0, values: [{ id: 1, value: "Red", order: 0, color: "#cc0000" }, { id: 2, value: "Blue", order: 1, color: null }] }], variants: [] }) as unknown as Product;
const show = (p: Product) =>
  render(<VariantsSection product={p} enabled defaultOpen onEnable={vi.fn()} onDisable={vi.fn()} onProductUpdate={vi.fn()} images={[]} onImagesChange={vi.fn()} />);

it("saves a colour beside each value, and can take one away", async () => {
  const p = product("Colour");
  updateProductOptions.mockResolvedValue(p);
  show(p);
  fireEvent.click(screen.getByRole("button", { name: "Colour of Red" }));
  fireEvent.click(screen.getByRole("button", { name: "No colour" }));
  fireEvent.click(screen.getByRole("button", { name: "Save options" }));
  await waitFor(() => expect(updateProductOptions).toHaveBeenCalledWith(7, [{ name: "Colour", values: ["Red", "Blue"], colors: ["", ""] }]));
});

it("an option that is not about colour asks first", () => {
  const p = product("Size");
  p.options[0].values[0].color = null;
  show(p);
  expect(screen.queryByRole("button", { name: "Colour of Red" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Add colours to these choices" }));
  expect(screen.getByRole("button", { name: "Colour of Red" })).toBeInTheDocument();
});
