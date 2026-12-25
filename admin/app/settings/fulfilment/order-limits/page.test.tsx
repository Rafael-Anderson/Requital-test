import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NO_DAY_VALUES, type OrderLimits } from "@/lib/order-limits";

const api = vi.hoisted(() => ({ getOrderLimits: vi.fn(), saveOrderLimits: vi.fn(), saveSpecialDay: vi.fn(), removeSpecialDay: vi.fn(), getShopBasics: vi.fn() }));
vi.mock("@/lib/api", () => api);
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { role: "admin" } }) }));
vi.mock("@/lib/outlet-context", () => ({ useOutletFilter: () => ({ outlets: [{ id: 3, name: "JLT" }, { id: 4, name: "Marina" }] }) }));
vi.mock("@/lib/dialogs", () => ({ confirmDialog: () => Promise.resolve(true) }));

vi.mock("@/components/ui/Toast", () => ({ useToast: () => vi.fn() }));

import OrderLimitsPage from "./page";

const closed = { ...NO_DAY_VALUES, closed: true };
const base: OrderLimits = {
  today: "2027-02-01",
  currency: "KWD",
  limits: [{ outletId: null, orderType: "delivery", maxPerSlot: 5, maxPerDay: null, leadMinutes: 240, minOrderAmount: "12.5" }],
  days: ["2027-03-01", "2027-03-02"].flatMap((day) => (["delivery", "pickup"] as const).map((orderType) => ({ ...closed, outletId: null, orderType, day, name: "Eid" }))),
};

beforeEach(() => {
  vi.clearAllMocks();
  api.getOrderLimits.mockResolvedValue(base);
  api.saveOrderLimits.mockResolvedValue(base);
  api.saveSpecialDay.mockResolvedValue(base);
  api.removeSpecialDay.mockResolvedValue({ ...base, days: [] });
});
afterEach(cleanup);

describe("Order limits", () => {
  it("saves the whole shop's numbers, an empty box as not set", async () => {
    render(<OrderLimitsPage />);
    const box = within(await screen.findByTestId("limits-delivery"));
    expect((box.getByLabelText("Notice you need") as HTMLInputElement).value).toBe("4");
    fireEvent.change(box.getByLabelText("Most orders in one day"), { target: { value: "40" } });
    fireEvent.change(box.getByLabelText("Most orders in one time slot"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Save changes/ }));
    await waitFor(() =>
      expect(api.saveOrderLimits).toHaveBeenCalledWith({
        delivery: { maxPerSlot: null, maxPerDay: 40, leadMinutes: 240, minOrderAmount: 12.5 },
        pickup: { maxPerSlot: null, maxPerDay: null, leadMinutes: null, minOrderAmount: null },
      }),
    );
  });

  it("shows a branch what it inherits and saves only its own", async () => {
    render(<OrderLimitsPage />);
    fireEvent.change(await screen.findByLabelText("Settings for"), { target: { value: "4" } });
    const box = within(screen.getByTestId("limits-delivery"));
    const slot = box.getByLabelText("Most orders in one time slot") as HTMLInputElement;
    expect([slot.value, slot.placeholder]).toEqual(["", "Shop: 5"]);
    expect((box.getByLabelText("Notice you need") as HTMLInputElement).placeholder).toBe("Shop: 4 hours");
    fireEvent.change(slot, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: /Save changes/ }));
    await waitFor(() => expect(api.saveOrderLimits.mock.calls[0][0]).toMatchObject({ outletId: 4, delivery: { maxPerSlot: 0, maxPerDay: null } }));
  });

  it("shows a holiday of several days as one line and removes all of it", async () => {
    render(<OrderLimitsPage />);
    expect(await screen.findByText(/Mon, 1 Mar to Tue, 2 Mar|Mon 1 Mar to Tue 2 Mar/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.removeSpecialDay.mock.calls).toEqual([["2027-03-01", null], ["2027-03-02", null]]));
  });

  it("adds a busy date with its own limit and fee", async () => {
    render(<OrderLimitsPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Add a date/ }));
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2027-02-14" } });
    fireEvent.change(screen.getByLabelText("Delivery on this date"), { target: { value: "own" } });
    fireEvent.change(screen.getByLabelText("Pickup on this date"), { target: { value: "usual" } });
    fireEvent.change(screen.getByLabelText("Most orders in a time slot"), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText("Delivery fee"), { target: { value: "extra" } });
    fireEvent.change(screen.getByLabelText("Extra (KWD)"), { target: { value: "1.25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.saveSpecialDay).toHaveBeenCalledWith({
        day: "2027-02-14",
        name: null,
        delivery: { ...NO_DAY_VALUES, maxPerSlot: 8, feeMode: "extra", feeAmount: 1.25 },
        pickup: NO_DAY_VALUES,
      }),
    );
  });
});
