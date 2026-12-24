import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ProductTabsSection from "./ProductTabsSection";
import type { SectionSettings, ThemeBlock } from "@/lib/theme-config-types";

const listProducts = vi.fn(async (_shop: string, _outlet: unknown, collectionId: number) =>
  Array.from({ length: 6 }, (_, i) => ({ id: collectionId * 100 + i, name: `C${collectionId} P${i}` })),
);
vi.mock("@/lib/api", () => ({ listProducts: (...a: unknown[]) => (listProducts as (...x: unknown[]) => unknown)(...a) }));
vi.mock("@/lib/shop-context", () => ({ useShop: () => ({ shopSlug: "s", previewMode: true, previewToken: "t", outlets: [{ id: 1 }], themeConfig: null }) }));
vi.mock("@/components/ProductCard", () => ({ default: ({ product }: { product: { name: string } }) => <p data-testid="card">{product.name}</p> }));

afterEach(() => {
  cleanup();
  listProducts.mockClear();
});

const view = (tabs: { id: string; label: string; collectionId: number }[], productLimit = 4) => (
  <ProductTabsSection sectionId="sec" settings={{ tabs, productLimit } as unknown as SectionSettings} blocks={[] as ThemeBlock[]} />
);
const names = () => screen.queryAllByTestId("card").map((c) => c.textContent);
const A = { id: "a", label: "One", collectionId: 1 };
const B = { id: "b", label: "Two", collectionId: 2 };

describe("ProductTabsSection", () => {
  it("shows the products of the tab that is open and asks for each collection once", async () => {
    render(view([A, B]));
    await waitFor(() => expect(names()).toEqual(["C1 P0", "C1 P1", "C1 P2", "C1 P3"]));
    fireEvent.click(screen.getByRole("button", { name: "Two" }));
    await waitFor(() => expect(names()[0]).toBe("C2 P0"));
    fireEvent.click(screen.getByRole("button", { name: "One" }));
    await waitFor(() => expect(names()[0]).toBe("C1 P0"));
    expect(listProducts).toHaveBeenCalledTimes(2);
  });

  it("follows the builder at once: another number of products, another collection", async () => {
    const { rerender } = render(view([A]));
    await waitFor(() => expect(names()).toHaveLength(4));
    rerender(view([A], 2));
    expect(names()).toHaveLength(2);
    rerender(view([{ ...A, collectionId: 7 }], 2));
    await waitFor(() => expect(names()).toEqual(["C7 P0", "C7 P1"]));
  });
});
