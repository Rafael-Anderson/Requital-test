import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import PlatformBillingPage from "./page";

const overview = vi.hoisted(() => vi.fn());
vi.mock("@/lib/platform-api", () => ({ PlatformApiError: class extends Error {}, platformBilling: { overview, plans: () => Promise.resolve({ plans: [], features: [] }) } }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => vi.fn() }));
afterEach(cleanup);

const base = {
  enabled: false, mode: "test", missing: ["Set at least one price for a plan on sale."],
  settings: { trialPlanId: 1, trialDays: 14, trialGraceDays: 7, paymentGraceDays: 14, cancelAfterDays: 16, vatPercent: 5 },
  counts: { trial: 1, paying: 2, late: 0, offline: 0, cancelled: 0, free: 0, legacy: 6 },
  monthlyIncome: [{ currency: "KWD", amount: 12.5, late: 0, shops: 1 }, { currency: "SAR", amount: 200, late: 100, shops: 1 }],
  checks: [],
};

it("cannot be switched on before it is ready, and keeps currencies apart", async () => {
  overview.mockResolvedValue(base);
  render(<PlatformBillingPage />);
  expect(((await screen.findByRole("switch", { name: "Billing" })) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText("Set at least one price for a plan on sale.")).toBeTruthy();
  expect(screen.getByText("12.500 KWD")).toBeTruthy();
  expect(screen.getByText("200.00 SAR")).toBeTruthy();
  expect(document.body.textContent).not.toContain("212");
});
