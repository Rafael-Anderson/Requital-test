import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import InventoryTabs from "./InventoryTabs";

let pathname = "/inventory";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
}));

let role = "admin";
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { role } }) }));

let buyingOn = false;
vi.mock("@/lib/useBuying", () => ({ useBuyingOn: () => buyingOn }));

describe("InventoryTabs", () => {
  it("leaves suppliers and purchase orders to Buying for a shop that has it", () => {
    buyingOn = true;
    render(<InventoryTabs />);
    buyingOn = false;
    expect(screen.queryByText("Suppliers")).not.toBeInTheDocument();
    expect(screen.queryByText("Purchase Orders")).not.toBeInTheDocument();
    expect(screen.getByText("Reorder")).toBeInTheDocument();
  });

  it("renders all seven tabs with the correct hrefs, Ingredients as the root tab", () => {
    render(<InventoryTabs />);
    expect(screen.getByText("Ingredients").closest("a")).toHaveAttribute("href", "/inventory");
    expect(screen.getByText("Categories").closest("a")).toHaveAttribute("href", "/inventory/categories");
    expect(screen.getByText("Scan to Stock").closest("a")).toHaveAttribute("href", "/inventory/scan");
    expect(screen.getByText("Suppliers").closest("a")).toHaveAttribute("href", "/inventory/suppliers");
    expect(screen.getByText("Purchase Orders").closest("a")).toHaveAttribute("href", "/inventory/purchase-orders");
    expect(screen.getByText("Reorder").closest("a")).toHaveAttribute("href", "/inventory/reorder");
    expect(screen.getByText("Movement History").closest("a")).toHaveAttribute("href", "/inventory/movements");
    expect(screen.queryByText("Products")).not.toBeInTheDocument();
  });

  it("highlights the tab matching the current path", () => {
    pathname = "/inventory/movements";
    render(<InventoryTabs />);
    expect(screen.getByText("Movement History").closest("a")).toHaveClass("text-accent-text");
    expect(screen.getByText("Ingredients").closest("a")).not.toHaveClass("text-accent-text");
  });

  it("shows a viewer only the lists they can read", () => {
    role = "viewer";
    render(<InventoryTabs />);
    expect(screen.getByText("Ingredients")).toBeInTheDocument();
    for (const tab of ["Scan to Stock", "Suppliers", "Purchase Orders", "Reorder"]) expect(screen.queryByText(tab)).not.toBeInTheDocument();
  });
});
