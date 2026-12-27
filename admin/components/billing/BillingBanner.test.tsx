import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import BillingBanner from "./BillingBanner";

const mocks = vi.hoisted(() => ({ inApp: false, role: "admin", banner: vi.fn(), path: "/" }));
vi.mock("@/lib/api", () => ({ billing: { banner: mocks.banner } }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { role: mocks.role } }) }));
vi.mock("@/lib/useIsApp", () => ({ useIsApp: () => mocks.inApp }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.path }));

beforeEach(() => Object.assign(mocks, { inApp: false, role: "admin" }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("says nothing while Requital does not charge", async () => {
  mocks.banner.mockResolvedValue({ open: false });
  const { container } = render(<BillingBanner />);
  await waitFor(() => expect(mocks.banner).toHaveBeenCalled());
  expect(container.textContent).toBe("");
});

it("says what is wrong, by when, and where to fix it", async () => {
  mocks.banner.mockResolvedValue({ open: true, message: { kind: "payment_failed", date: "2027-01-09T10:00:00Z" } });
  render(<BillingBanner />);
  expect((await screen.findByRole("alert")).textContent).toContain("9 January 2027");
  expect(screen.getByRole("link", { name: "Pay now" }).getAttribute("href")).toBe("/settings/business/plan-billing");
});

it("does not even ask in the phone app, or for staff who are not admins", () => {
  mocks.inApp = true;
  render(<BillingBanner />);
  Object.assign(mocks, { inApp: false, role: "cashier" });
  render(<BillingBanner />);
  expect(mocks.banner).not.toHaveBeenCalled();
});
