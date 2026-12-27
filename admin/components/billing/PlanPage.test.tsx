import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import PlanPage from "./PlanPage";
import type { BillingOverview } from "@/lib/billing";

const mocks = vi.hoisted(() => {
  class ApiError extends Error {
    constructor(message: string, public status: number, public code?: string) {
      super(message);
    }
  }
  return {
    ApiError,
    inApp: false,
    leaveFor: vi.fn(),
    billing: { overview: vi.fn(), checkout: vi.fn(), preview: vi.fn(), change: vi.fn(), pay: vi.fn(), cancel: vi.fn(), card: vi.fn(), refresh: vi.fn(), undoCancel: vi.fn() },
  };
});
vi.mock("@/lib/api", () => ({ ApiError: mocks.ApiError, billing: mocks.billing }));
vi.mock("@/lib/native", () => ({ isApp: () => mocks.inApp, BACK_ONLINE: "back" }));
vi.mock("@/lib/page-load", () => ({ leaveFor: mocks.leaveFor }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { role: "admin" }, refreshUser: vi.fn() }) }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => vi.fn() }));
vi.mock("./CurrentPlan", () => ({ default: () => <p>today&apos;s page</p> }));

const price = (id: number, subtotal: number, interval: "month" | "year" = "month") => ({
  id, interval, currency: "SAR", subtotal, tax: subtotal * 0.05, taxPercent: 5, total: subtotal * 1.05,
});
const plan = (id: number, name: string, amount: number) => ({
  id, name, description: null, sortOrder: id, orderGuide: 300, features: [{ key: "slider", included: id > 1 }], prices: [price(id, amount)],
});
const base: BillingOverview = {
  testMode: false, canManage: true, kind: "stripe", status: "active", plan: { id: 2, name: "Shop" }, interval: "month", planPriceId: 2,
  price: price(2, 200), nextPayment: { date: "2027-02-01T10:00:00Z", ...price(2, 200) }, pending: null, trialEndsAt: null, endsAt: null, offlineAt: null,
  cancelledAt: null, dataKeptUntil: null, countryCharged: true, canPay: true, vatPercent: 5, plans: [plan(1, "Starter", 100), plan(2, "Shop", 200)],
  details: { saved: true, legalName: "Rose LLC", email: "a@b.co", extraEmail: "", countryCode: "AE", city: "", address: "", taxId: "" },
  usage: { period: "2027-01", used: 12, guide: 300, percent: 4 }, invoices: [],
};
const show = async (over: Partial<BillingOverview>) => {
  mocks.billing.overview.mockResolvedValue({ ...base, ...over });
  render(<PlanPage />);
  await screen.findByText(/^Orders in|^Orders this month$|Your plan is free/, { selector: "h2" });
};

beforeEach(() => {
  mocks.inApp = false;
  mocks.billing.card.mockResolvedValue({ card: null });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Plan & Billing", () => {
  it("stays today's page while Requital does not charge", async () => {
    mocks.billing.overview.mockRejectedValue(new mocks.ApiError("off", 404, "billing_off"));
    render(<PlanPage />);
    expect(await screen.findByText("today's page")).toBeTruthy();
  });

  it("offers a retry when it could not load", async () => {
    mocks.billing.overview.mockRejectedValue(new mocks.ApiError("x", 500));
    render(<PlanPage />);
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("shows no price, plan or link to buy in the phone app", async () => {
    mocks.inApp = true;
    await show({ kind: "trial", status: "past_due", offlineAt: "2027-01-09T00:00:00Z" });
    expect(document.body.textContent).toContain("12");
    expect(document.body.textContent).not.toMatch(/SAR|plan|trial|pay|Starter|Shop/i);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("shows the exact amount before the first payment, then goes to Stripe", async () => {
    mocks.billing.checkout.mockResolvedValue({ url: "https://stripe.test/x" });
    await show({ kind: "trial", status: "trialing", trialEndsAt: "2099-01-01T00:00:00Z", planPriceId: null });
    fireEvent.click(screen.getByRole("button", { name: "Choose Starter" }));
    const box = within(screen.getByRole("dialog"));
    expect(box.getAllByText("105.00 SAR").length).toBeGreaterThan(0);
    expect(mocks.billing.checkout).not.toHaveBeenCalled();
    fireEvent.click(box.getByRole("button", { name: "Go to payment" }));
    await waitFor(() => expect(mocks.leaveFor).toHaveBeenCalledWith("https://stripe.test/x"));
  });

  it("a free legacy shop has to say it gives up its free plan", async () => {
    mocks.billing.checkout.mockResolvedValue({ url: "u" });
    await show({ kind: "legacy", planPriceId: null });
    expect(screen.queryByRole("button", { name: /Choose/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel my plan" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show paid plans" }));
    fireEvent.click(screen.getByRole("button", { name: "Choose Starter" }));
    const go = screen.getByRole("button", { name: "Go to payment" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("I give up my free plan"));
    fireEvent.click(go);
    await waitFor(() => expect(mocks.billing.checkout).toHaveBeenCalledWith(1, true));
  });

  it("asks again when the amount changed since it was shown", async () => {
    const shown = { plan: "Starter", interval: "month", price: price(1, 100), losing: ["slider"], starts: "now", date: "2027-01-01T00:00:00Z", dueNow: { currency: "SAR", subtotal: 50, tax: 2.5, total: 52.5 }, prorationDate: 7, nextDate: "2027-02-01T00:00:00Z" };
    mocks.billing.preview.mockResolvedValueOnce(shown).mockResolvedValueOnce({ ...shown, dueNow: { ...shown.dueNow, total: 60 } });
    mocks.billing.change.mockRejectedValue(new mocks.ApiError("The amount changed. Look again.", 409, "look_again"));
    await show({});
    fireEvent.click(screen.getByRole("button", { name: "Choose Starter" }));
    expect(await screen.findByText("52.50 SAR")).toBeTruthy();
    expect(screen.getByText(/does not include: Slider couriers/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Pay and change" }));
    expect(await screen.findByText("60.00 SAR")).toBeTruthy();
    expect(mocks.billing.change).toHaveBeenCalledWith({ planPriceId: 1, prorationDate: 7, expectedTotal: 52.5 });
    expect(screen.getByRole("alert").textContent).toContain("Look again");
  });

  it("a late payment has one thing to do", async () => {
    await show({ status: "past_due", offlineAt: "2027-01-09T00:00:00Z", invoices: [{ id: 1, number: "R-1", paid: false, currency: "SAR", total: 210, amountDue: 210, issuedAt: "2027-01-01T00:00:00Z" }] });
    expect(screen.getByRole("button", { name: "Pay now" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Choose/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel my plan" })).toBeTruthy();
  });

  it("cancels in one step, with the last day shown and no reason needed", async () => {
    mocks.billing.cancel.mockResolvedValue({});
    await show({});
    fireEvent.click(screen.getByRole("button", { name: "Cancel my plan" }));
    expect(within(screen.getByRole("dialog")).getByText("1 February 2027")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel plan" }));
    await waitFor(() => expect(mocks.billing.cancel).toHaveBeenCalledWith(undefined));
  });

  it("an admin who is not the owner can pay but not change", async () => {
    await show({ canManage: false });
    expect(screen.queryByRole("button", { name: /Choose|Cancel|Change|Edit/ })).toBeNull();
  });
});
