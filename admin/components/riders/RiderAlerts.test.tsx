import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ getShopBasics: vi.fn(), listLiveOffers: vi.fn(), riderOrderAction: vi.fn(), getRiderState: vi.fn() }));
const auth = vi.hoisted(() => ({ role: "cashier" }));
vi.mock("@/lib/api", () => api);
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: auth }) }));
vi.mock("@/lib/notification-sound", () => ({ playOrderSound: vi.fn() }));

import RiderAlerts from "./RiderAlerts";

beforeEach(() => {
  vi.clearAllMocks();
  auth.role = "cashier";
  api.getShopBasics.mockResolvedValue({ riderAccounts: true });
  api.listLiveOffers.mockResolvedValue([
    { id: 1, orderId: 9, orderNumber: 44, attention: "nobody" },
    { id: 2, orderId: 10, orderNumber: 45, attention: null },
  ]);
  api.riderOrderAction.mockResolvedValue({});
});
afterEach(cleanup);

it("tells staff about an order nobody took and can be put away", async () => {
  render(<RiderAlerts />);
  expect(await screen.findByText("#44")).toBeTruthy();
  expect(screen.queryByText("#45")).toBeNull();
  expect(screen.getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/orders?orderId=9");
  fireEvent.click(screen.getByLabelText(/Put away/));
  await waitFor(() => expect(api.riderOrderAction).toHaveBeenCalledWith(9, "cancel"));
});

it("asks for nothing when the shop has no rider accounts, or for a viewer", async () => {
  api.getShopBasics.mockResolvedValue({ riderAccounts: false });
  render(<RiderAlerts />);
  await waitFor(() => expect(api.getShopBasics).toHaveBeenCalled());
  cleanup();
  auth.role = "viewer";
  render(<RiderAlerts />);
  expect(api.listLiveOffers).not.toHaveBeenCalled();
  expect(api.getShopBasics).toHaveBeenCalledTimes(1);
});
