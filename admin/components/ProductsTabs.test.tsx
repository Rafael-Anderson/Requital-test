import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import ProductsTabs from "./ProductsTabs";

let pathname = "/products";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
}));

let role = "admin";
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { role } }) }));

describe("ProductsTabs", () => {
  it("renders every tab with the correct href", () => {
    render(<ProductsTabs />);
    expect(screen.getByText("Products").closest("a")).toHaveAttribute("href", "/products");
    expect(screen.getByText("Collections").closest("a")).toHaveAttribute("href", "/products/categories");
    expect(screen.getByText("Templates").closest("a")).toHaveAttribute("href", "/products/templates");
    expect(screen.getByText("Discounts").closest("a")).toHaveAttribute("href", "/products/discounts");
    expect(screen.getByText("Gift Cards").closest("a")).toHaveAttribute("href", "/products/gift-cards");
    expect(screen.getByText("Brands").closest("a")).toHaveAttribute("href", "/products/brands");
  });

  it("highlights the tab matching the current path", () => {
    pathname = "/products/discounts";
    render(<ProductsTabs />);
    expect(screen.getByText("Discounts").closest("a")).toHaveClass("text-accent-text");
    expect(screen.getByText("Products").closest("a")).not.toHaveClass("text-accent-text");
  });

  it("shows a viewer only the lists they can read", () => {
    role = "viewer";
    render(<ProductsTabs />);
    expect(screen.getByText("Collections")).toBeInTheDocument();
    for (const tab of ["Templates", "Discounts", "Gift Cards"]) expect(screen.queryByText(tab)).not.toBeInTheDocument();
  });
});
