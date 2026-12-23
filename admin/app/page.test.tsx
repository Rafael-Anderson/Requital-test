import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import HomePage from "./page";
import { getShopBasics } from "@/lib/api";

vi.mock("@/lib/api", () => ({
  getShopBasics: vi.fn(),
}));

let account: { role: string; canDeliver?: boolean } = { role: "admin" };
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: account }),
}));

function renderPage() {
  return render(<HomePage />);
}

describe("HomePage — Phase B app restructure", () => {
  it("shows a Products tile pointing at /products, alongside Inventory", async () => {
    vi.mocked(getShopBasics).mockResolvedValue({ productEditorMode: "advanced" } as never);
    renderPage();

    await waitFor(() => expect(screen.getByText("Products").closest("a")).toHaveAttribute("href", "/products"));
    expect(screen.getByText("Inventory").closest("a")).toHaveAttribute("href", "/inventory");
  });

  it("no longer shows Discounts, Gift Cards, Draft Orders, or Abandoned Carts tiles (moved into Products/Orders tabs)", async () => {
    vi.mocked(getShopBasics).mockResolvedValue({ productEditorMode: "advanced" } as never);
    renderPage();

    await waitFor(() => expect(screen.getByText("Products")).toBeInTheDocument());
    expect(screen.queryByText("Discounts")).not.toBeInTheDocument();
    expect(screen.queryByText("Gift Cards")).not.toBeInTheDocument();
    expect(screen.queryByText("Draft Orders")).not.toBeInTheDocument();
    expect(screen.queryByText("Abandoned Carts")).not.toBeInTheDocument();
  });

  it("no longer shows a Failed Jobs tile (moved into Settings)", async () => {
    vi.mocked(getShopBasics).mockResolvedValue({ productEditorMode: "advanced" } as never);
    renderPage();

    await waitFor(() => expect(screen.getByText("Products")).toBeInTheDocument());
    expect(screen.queryByText("Failed Jobs")).not.toBeInTheDocument();
  });
});

describe("HomePage — Reports tile mode gating", () => {
  it("simple mode: greys out the Reports tile (not a link)", async () => {
    vi.mocked(getShopBasics).mockResolvedValue({ productEditorMode: "simple" } as never);
    renderPage();

    await waitFor(() => expect(screen.getByText("Reports").closest("a")).toBeNull());
    expect(screen.getByText("Reports").closest("[aria-disabled='true']")).toBeInTheDocument();
  });

  it("advanced mode: Reports tile is a normal link", async () => {
    vi.mocked(getShopBasics).mockResolvedValue({ productEditorMode: "advanced" } as never);
    renderPage();

    await waitFor(() => expect(screen.getByText("Reports").closest("a")).toHaveAttribute("href", "/reports"));
  });
});

describe("HomePage — Theme tile dynamic-theme-builder badge", () => {
  it("shows a Beta badge on the Theme tile when dynamicThemeBuilderEnabled is on", async () => {
    vi.mocked(getShopBasics).mockResolvedValue({
      productEditorMode: "advanced",
      dynamicThemeBuilderEnabled: true,
    } as never);
    renderPage();

    const themeTile = await screen.findByText("Theme");
    await waitFor(() =>
      expect(themeTile.closest("a")?.querySelector("[title='Dynamic theme builder enabled']")).toBeInTheDocument(),
    );
  });

  it("shows no badge when dynamicThemeBuilderEnabled is off (the default)", async () => {
    vi.mocked(getShopBasics).mockResolvedValue({
      productEditorMode: "advanced",
      dynamicThemeBuilderEnabled: false,
    } as never);
    renderPage();

    const themeTile = await screen.findByText("Theme");
    await waitFor(() => expect(themeTile.closest("a")).toHaveAttribute("href", "/theme"));
    expect(themeTile.closest("a")?.querySelector("[title='Dynamic theme builder enabled']")).not.toBeInTheDocument();
  });
});

describe("HomePage: each role sees only what it can use", () => {
  const tiles = async (who: typeof account) => {
    account = who;
    vi.mocked(getShopBasics).mockResolvedValue({ productEditorMode: "advanced" } as never);
    renderPage();
    await waitFor(() => expect(screen.getByText("Orders")).toBeInTheDocument());
    account = { role: "admin" };
    return screen.getAllByRole("link").map((a) => a.getAttribute("href"));
  };

  it("cashier: orders only", async () =>
    expect(await tiles({ role: "cashier" })).toEqual(["/orders", "/orders/draft-orders/new", "/orders/draft-orders"]));

  it("order manager: no products, stock or dashboard", async () =>
    expect(await tiles({ role: "order_manager" })).toEqual(["/orders", "/orders/draft-orders/new", "/orders/draft-orders"]));

  it("viewer: also customers, reports and the activity log", async () =>
    expect(await tiles({ role: "viewer" })).toEqual(["/dashboard", "/orders", "/products", "/inventory", "/customers", "/reports", "/activity-log"]));

  it("store manager: everything day to day, no theme or integrations", async () => {
    const hrefs = await tiles({ role: "manager" });
    expect(hrefs).toContain("/settings");
    expect(hrefs).toContain("/products");
    for (const h of ["/theme", "/bio-links", "/integrations"]) expect(hrefs).not.toContain(h);
  });

  it("anyone who can also deliver gets My deliveries", async () =>
    expect(await tiles({ role: "branch", canDeliver: true })).toContain("/deliveries"));
});
