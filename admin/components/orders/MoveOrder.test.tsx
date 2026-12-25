import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Order } from "@/lib/types";

const api = vi.hoisted(() => ({ getFullness: vi.fn(), moveOrder: vi.fn(), getShopBasics: vi.fn() }));
vi.mock("@/lib/api", () => ({ ...api, isOverLimit: (e: { code?: string }) => e.code === "over_limit" }));

vi.mock("@/components/ui/Toast", () => ({ useToast: () => vi.fn() }));

import MoveOrderDialog, { canMove, OverLimitNote } from "./MoveOrder";

const order = { id: 9, shopOrderNumber: 41, outletId: 3, status: "confirmed", channel: null, orderType: "delivery", deliveryDate: "2027-02-14T00:00:00.000Z", deliveryTimeSlot: "10:00-12:00" } as unknown as Order;
const day = (slots: object[]) => ({ today: "2027-02-10", days: [{ day: "2027-02-14", delivery: { closed: false, name: null, orders: 5, limit: null, slots, otherTimes: 0 }, pickup: { slots: [] } }] });
const show = () => {
  const on = { onClose: vi.fn(), onMoved: vi.fn() };
  render(<MoveOrderDialog order={order} {...on} />);
  return on;
};

beforeEach(() => {
  vi.clearAllMocks();
  api.getFullness.mockResolvedValue(
    day([
      { slot: "10:00-12:00", orders: 2, limit: 5 },
      { slot: "12:00-14:00", orders: 5, limit: 5 },
    ]),
  );
  api.moveOrder.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe("moving an order", () => {
  it("shows how full each time is and moves it", async () => {
    const on = show();
    await screen.findByRole("option", { name: "12:00-14:00 (5 of 5, full)" });
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await waitFor(() => expect(on.onMoved).toHaveBeenCalled());
    expect(api.moveOrder).toHaveBeenCalledWith(9, { deliveryDate: "2027-02-14", deliveryTimeSlot: "10:00-12:00" });
  });

  it("goes over a limit only after a second, plain yes", async () => {
    api.moveOrder.mockRejectedValueOnce(Object.assign(new Error("12:00-14:00 is full (5 orders)."), { code: "over_limit" }));
    const on = show();
    await screen.findByRole("option", { name: /12:00-14:00/ });
    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "12:00-14:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    expect((await screen.findByRole("alert")).textContent).toContain("is full (5 orders)");
    expect(on.onMoved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Move it anyway" }));
    await waitFor(() => expect(on.onMoved).toHaveBeenCalled());
    expect(api.moveOrder).toHaveBeenLastCalledWith(9, { deliveryDate: "2027-02-14", deliveryTimeSlot: "12:00-14:00", allowOverLimit: true });
  });

  it("asks again when the time is changed after a warning", async () => {
    api.moveOrder.mockRejectedValueOnce(Object.assign(new Error("Full."), { code: "over_limit" }));
    show();
    await screen.findByRole("option", { name: /12:00-14:00/ });
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await screen.findByRole("button", { name: "Move it anyway" });
    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "12:00-14:00" } });
    expect(screen.queryByRole("button", { name: "Move it anyway" })).toBeNull();
  });

  it("takes a typed time when the shop has none that day", async () => {
    api.getFullness.mockResolvedValue(day([]));
    show();
    expect(await screen.findByPlaceholderText("e.g. 14:00-16:00")).toBeTruthy();
  });

  it("leaves marketplace orders and finished ones alone", () => {
    expect(canMove(order)).toBe(true);
    expect(canMove({ ...order, channel: "deliveroo" })).toBe(false);
    expect(canMove({ ...order, status: "out_for_delivery" })).toBe(false);
  });

  it("says why an order is over the limit, and nothing for the others", () => {
    const { rerender, container } = render(<OverLimitNote order={{ ...order, overLimit: null }} />);
    expect(container.textContent).toBe("");
    rerender(<OverLimitNote order={{ ...order, overLimit: "paid_late" }} />);
    expect(screen.getByTestId("over-limit").textContent).toContain("Paid after its time had filled up");
  });
});
