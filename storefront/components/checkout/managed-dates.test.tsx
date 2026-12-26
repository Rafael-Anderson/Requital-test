import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { addDaysToDateKey, dateKeyInTimezone } from "@/lib/slots";
import { HttpErrorStub } from "./managed-dates.fixture";
import type { AvailableDay } from "@/lib/types";

// The checkout of a shop that set limits, closed dates or notice for its dates.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/cart", () => ({
  useCart: () => ({ items: [{ productId: 1, name: "Red roses", price: 50, quantity: 2, thumbnail: "https://x.test/r.jpg" }], subtotal: 100, note: "", clear: vi.fn() }),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ customer: null }) }));
const api = vi.hoisted(() => ({ createOrder: vi.fn(), quote: vi.fn(), availability: vi.fn() }));
vi.mock("@/lib/api", async () => ({
  HttpError: (await import("./managed-dates.fixture")).HttpErrorStub,
  resolveImageUrl: (u: string | null) => u,
  captureAbandonedCart: vi.fn().mockResolvedValue(undefined),
  createOrder: api.createOrder,
  listMyAddresses: vi.fn().mockResolvedValue([]),
  quoteDelivery: api.quote,
  getAvailability: api.availability,
}));
vi.mock("@/components/PromoCodeField", () => ({ default: () => null }));
vi.mock("@/components/GiftCardCodeField", () => ({ default: () => null }));
vi.mock("@/components/StoreCreditField", () => ({ default: () => null }));
const outlet = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/lib/shop-context", () => ({
  useShop: () => ({
    shopSlug: "s", shopBasePath: "/s", regions: [], regionLabel: "Emirate",
    shop: { currency: "AED", timezone: "Asia/Dubai", taxRate: "0", pickupPaymentCashOnPickup: true, enabledPaymentProviders: [], deliveryHours: null, pickupHours: null, deliveryTimeSlotGapMinutes: 60, pickupTimeSlotGapMinutes: 60, allowSameDayOrders: true, allowNextDayOrders: true },
    outlets: [{ id: 1, name: "Main", area: null, phone: null, deliveryEnabled: false, pickupEnabled: true, isOpen: true, ...outlet.current }],
  }),
}));

import { useCheckoutForm } from "@/lib/useCheckoutForm";
import { nextFree } from "@/lib/useAvailability";
import CheckoutLayout from "./CheckoutLayout";
import { dayLabel } from "./DateNotice";

const Page = () => <CheckoutLayout {...useCheckoutForm()} />;
const today = dateKeyInTimezone(new Date(), "Asia/Dubai")!;
const TEN = "10:00 AM - 11:00 AM";
const ELEVEN = "11:00 AM - 12:00 PM";
const day = (n: number, over: Partial<AvailableDay> = {}): AvailableDay => ({
  day: addDaysToDateKey(today, n), state: "open", name: null, fee: null, minOrder: null, slots: [{ slot: TEN, full: false }, { slot: ELEVEN, full: false }], ...over,
});
const days = (list: AvailableDay[], required = true) => api.availability.mockResolvedValue({ required, days: list });
// The cell of a day, whatever month is on screen.
function pick(d: AvailableDay) {
  const cell = () => document.querySelector<HTMLButtonElement>(`[data-date="${d.day}"]`);
  if (!cell()) fireEvent.click(screen.getByLabelText("Next month"));
  fireEvent.click(cell()!);
  return cell()!;
}
const place = () => screen.getByRole("button", { name: "Place order" });

beforeEach(() => {
  vi.clearAllMocks();
  outlet.current = { managedDates: ["pickup"] };
  api.quote.mockResolvedValue({ status: "pickup_free", reason: null, subtotal: "100", discountAmount: "0", taxAmount: "0", deliveryFee: "0", total: "100" });
});
afterEach(cleanup);

describe("a shop that manages its dates", () => {
  it("asks nothing and stays optional for a shop that does not", async () => {
    outlet.current = {};
    render(<Page />);
    expect(screen.getByText(/Pickup date/)).toHaveTextContent("(optional)");
    await waitFor(() => expect(api.quote).toHaveBeenCalled());
    expect(api.availability).not.toHaveBeenCalled();
    expect(api.quote.mock.calls[0][1]).not.toHaveProperty("deliveryDate", expect.anything());
  });

  it("uses the chosen date's own minimum", async () => {
    days([day(1, { minOrder: "150" }), day(2)]);
    render(<Page />);
    await screen.findByText("Choose a pickup date to place your order.");
    expect(screen.queryByTestId("minimum-order")).not.toBeInTheDocument();
    pick(day(1));
    expect((await screen.findAllByTestId("minimum-order"))[0]).toHaveTextContent(/Minimum order for pickup: 150.*Add 50.* more/);
    pick(day(2));
    await waitFor(() => expect(screen.queryByTestId("minimum-order")).not.toBeInTheDocument());
  });

  it("wants a date, and shows a full slot as full", async () => {
    days([day(0, { state: "late", slots: [] }), day(1, { slots: [{ slot: TEN, full: true }, { slot: ELEVEN, full: false }] })]);
    render(<Page />);
    expect(await screen.findByText("Choose a pickup date to place your order.")).toBeInTheDocument();
    expect(screen.getByText(/Pickup date/)).not.toHaveTextContent("(optional)");
    pick(day(1));
    fireEvent.click(screen.getByRole("button", { name: "Select a time slot" }));
    const ten = screen.getByRole("option", { name: /^10:00/ });
    expect(ten).toBeDisabled();
    expect(ten).toHaveTextContent("Full");
    fireEvent.click(screen.getByRole("option", { name: /^11:00/ }));
    expect(screen.queryByText(/to place your order\./)).toBeNull();
    // The quote knows the date: some have their own fee.
    await waitFor(() => expect(api.quote.mock.lastCall![1]).toHaveProperty("deliveryDate", day(1).day));
  });

  it("says why a day cannot be had, and offers the next free one", async () => {
    const full = day(1, { state: "full", name: "Valentine's Day", slots: [{ slot: TEN, full: true }] });
    days([day(0, { state: "closed", slots: [] }), full, day(2, { state: "closed", slots: [] }), day(3)]);
    render(<Page />);
    await waitFor(() => expect(api.availability).toHaveBeenCalled());
    await screen.findByText("Choose a pickup date to place your order.");
    const cell = pick(full);
    expect(cell).toHaveAccessibleName(/, full$/);
    const note = screen.getByTestId("date-notice");
    expect(note).toHaveTextContent(`Valentine's Day, ${dayLabel(full.day, "en")} is fully booked.`);
    expect(screen.queryByText("Time slot")).toBeNull();
    fireEvent.click(within(note).getByRole("button", { name: /Next free/ }));
    expect(screen.queryByTestId("date-notice")).toBeNull();
    expect(screen.getByRole("button", { name: TEN })).toBeInTheDocument();
  });

  it("the last place taken by somebody else: says so, asks again and offers the next one", async () => {
    days([day(0, { state: "closed", slots: [] }), day(1)]);
    render(<Page />);
    await screen.findByText("Choose a pickup date to place your order.");
    pick(day(1));
    fireEvent.click(screen.getByRole("button", { name: "Select a time slot" }));
    fireEvent.click(screen.getByRole("option", { name: /^10:00/ }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Sara" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "0501234567" } });
    await waitFor(() => expect(place()).toBeEnabled());
    api.createOrder.mockRejectedValue(new HttpErrorStub("10:00 AM - 11:00 AM has just filled up. Choose another time.", 409, "slot_full"));
    days([day(0, { state: "closed", slots: [] }), day(1, { slots: [{ slot: TEN, full: true }, { slot: ELEVEN, full: false }] })]);
    fireEvent.submit(screen.getByTestId("checkout-form"));
    expect(await screen.findByRole("alert")).toHaveTextContent("has just filled up");
    const next = await screen.findAllByRole("button", { name: /Next free.*11:00 AM/ });
    expect(place()).toBeDisabled();
    fireEvent.click(next.at(-1)!);
    await waitFor(() => expect(place()).toBeEnabled());
  });

  it("still lets people order when the dates cannot be loaded: the server decides", async () => {
    api.availability.mockRejectedValue(new Error("offline"));
    render(<Page />);
    await waitFor(() => expect(api.availability).toHaveBeenCalled());
    pick(day(1));
    fireEvent.click(await screen.findByRole("button", { name: "Select a time slot" }));
    fireEvent.click(screen.getByRole("option", { name: /^10:00/ }));
    expect(screen.queryByText(/to place your order\./)).toBeNull();
  });

  it("tells the minimum order before anything else is filled in", async () => {
    outlet.current = { minOrder: { delivery: null, pickup: "150" } };
    render(<Page />);
    expect(screen.getByTestId("minimum-order")).toHaveTextContent(/Minimum order for pickup: 150.*Add 50.*more/);
  });
});

describe("nextFree", () => {
  const map = (list: AvailableDay[]) => new Map(list.map((d) => [d.day, d]));
  it("looks later the same day first, then further on, never back", () => {
    const list = map([day(0), day(1, { slots: [{ slot: TEN, full: true }, { slot: ELEVEN, full: false }] }), day(2, { state: "full" }), day(3)]);
    expect(nextFree(list, day(1).day, TEN)).toEqual({ day: day(1).day, slot: ELEVEN });
    expect(nextFree(list, day(1).day, ELEVEN)).toEqual({ day: day(3).day, slot: TEN });
    expect(nextFree(list, day(4).day)).toBeNull();
  });
});
