import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import MenuBuilder from "./MenuBuilder";
import { ToastProvider } from "@/components/ui/Toast";
import { getMenuSettings, listMenuItems, updateMenuSettings } from "@/lib/api";
import type { MenuItem } from "@/lib/types";

vi.mock("@/lib/api", () => ({
  createMenuItem: vi.fn(),
  deleteMenuItem: vi.fn(),
  getMenuSettings: vi.fn(),
  listCollections: vi.fn().mockResolvedValue([]),
  listMenuItems: vi.fn(),
  listProducts: vi.fn().mockResolvedValue([]),
  reorderMenuItems: vi.fn(),
  updateMenuItem: vi.fn(),
  updateMenuSettings: vi.fn(),
}));

const link = (id: number, name: string): MenuItem => ({
  id,
  label: `To ${name}`,
  type: "LINK",
  displayOrder: id,
  style: null,
  collectionId: id,
  collection: { id, name, slug: name },
  collections: [],
  columns: [],
});

describe("MenuBuilder and empty collections", () => {
  beforeEach(() => {
    vi.mocked(listMenuItems).mockResolvedValue([link(1, "Roses"), link(2, "Tulips")]);
    vi.mocked(getMenuSettings).mockResolvedValue({ hideEmptyMenuLinks: false, emptyCollectionIds: [2] });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("says which link opens an empty collection, and hides such links when asked", async () => {
    vi.mocked(updateMenuSettings).mockResolvedValue({ hideEmptyMenuLinks: true, emptyCollectionIds: [2] });
    render(
      <ToastProvider>
        <MenuBuilder />
      </ToastProvider>,
    );
    expect(await screen.findByText(/Tulips has no products\. Shoppers who tap it find nothing\./)).toBeTruthy();
    expect(screen.queryByText(/Roses has no products/)).toBeNull();
    const toggle = screen.getByRole("switch", { name: "Hide links to empty collections" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    await waitFor(() => expect(updateMenuSettings).toHaveBeenCalledWith(true));
    expect(await screen.findByText(/Shoppers do not see this link\./)).toBeTruthy();
  });

  it("puts the switch back when it did not save", async () => {
    vi.mocked(updateMenuSettings).mockRejectedValue(new Error("down"));
    render(
      <ToastProvider>
        <MenuBuilder />
      </ToastProvider>,
    );
    const toggle = await screen.findByRole("switch", { name: "Hide links to empty collections" });
    fireEvent.click(toggle);
    await waitFor(() => expect(updateMenuSettings).toHaveBeenCalled());
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
  });
});
