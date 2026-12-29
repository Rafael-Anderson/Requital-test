import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import UnpaidOrdersPage from "./page";
import { listUnpaidOrders, type UnpaidOrder } from "@/lib/platform-api";
import { startImpersonation } from "@/lib/impersonation";

vi.mock("@/lib/platform-api", () => ({ listUnpaidOrders: vi.fn(), getShopNames: vi.fn(async () => []) }));
vi.mock("@/lib/impersonation", () => ({ startImpersonation: vi.fn() }));
afterEach(cleanup);

const order = (over: Partial<UnpaidOrder>): UnpaidOrder => ({
  id: 900,
  number: 12,
  shopId: 3,
  shopName: "Rosie",
  shopAddress: "https://rosie.example.com/",
  status: "delivered",
  createdAt: "2026-12-01T10:00:00Z",
  deliveryDate: null,
  due: "150.00",
  currency: "AED",
  method: "card_online",
  kind: "online",
  reason: null,
  ...over,
});

describe("Unpaid orders page", () => {
  it("keeps the two kinds apart, shows the reason, and opens the order in its shop", async () => {
    vi.mocked(listUnpaidOrders).mockResolvedValue({
      more: false,
      orders: [order({ reason: "Regular customer" }), order({ id: 901, number: 13, kind: "unknown", method: null })],
    });
    render(<UnpaidOrdersPage />);
    expect(await screen.findByRole("heading", { name: "Should have been paid online" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Nobody noted how it is paid" })).toBeTruthy();
    expect(screen.getByText("Staff went on: Regular customer")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open order 12 of Rosie" }));
    expect(startImpersonation).toHaveBeenCalledWith(3, "/orders/900");
  });

  it("says so when there is nothing", async () => {
    vi.mocked(listUnpaidOrders).mockResolvedValue({ more: false, orders: [] });
    render(<UnpaidOrdersPage />);
    expect(await screen.findByText(/Every order that was prepared or delivered is paid/)).toBeTruthy();
  });
});
