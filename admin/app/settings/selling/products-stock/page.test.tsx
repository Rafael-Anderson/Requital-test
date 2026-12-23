import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ProductsStockPage from "./page";
import { ToastProvider } from "@/components/ui/Toast";
import { getShop, updateShop } from "@/lib/api";
import type { Shop } from "@/lib/types";

vi.mock("@/lib/api", () => ({ getShop: vi.fn(), updateShop: vi.fn() }));

const baseShop = { autoDeductIngredientStock: true, productEditorMode: "simple" } as unknown as Shop;

function renderPage() {
  return render(
    <ToastProvider>
      <ProductsStockPage />
    </ToastProvider>,
  );
}

describe("Products and stock", () => {
  it("defaults to Simple, and saving Advanced calls updateShop with the new mode", async () => {
    const user = userEvent.setup();
    vi.mocked(getShop).mockResolvedValue(baseShop);
    vi.mocked(updateShop).mockResolvedValue(baseShop);
    renderPage();

    await waitFor(() => expect(screen.getByText("Product Editor")).toBeInTheDocument());
    const simpleButton = screen.getByText("Simple");
    expect(simpleButton.className).toMatch(/bg-accent/);

    await user.click(screen.getByText("Advanced"));
    await user.click(screen.getByText("Save changes"));

    await waitFor(() =>
      expect(updateShop).toHaveBeenCalledWith(expect.objectContaining({ productEditorMode: "advanced" })),
    );
  });

  it("says the auto-deduct toggle covers recipe ingredients only and plain products always deduct", async () => {
    vi.mocked(getShop).mockResolvedValue(baseShop);
    renderPage();

    const box = await screen.findByLabelText(/Auto-deduct recipe ingredient stock/i);
    expect(box).toBeChecked();
    const hint = screen.getByText(/Applies to recipe ingredients only/);
    expect(hint.textContent).toMatch(/Products without a recipe always deduct their own stock/);
    expect(hint.textContent).not.toContain("\u2014");
  });
});
