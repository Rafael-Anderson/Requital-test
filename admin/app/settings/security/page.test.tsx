import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const auth = { user: { role: "admin", twoFactor: { enabled: false } } as Record<string, unknown>, refreshUser: vi.fn() };
vi.mock("@/lib/auth-context", () => ({ useAuth: () => auth }));
vi.mock("@/components/security/TwoFactorCard", () => ({ default: () => <div>two-factor</div> }));
vi.mock("@/components/security/ShopTwoFactorPolicyCard", () => ({ default: () => <div>policy</div> }));
vi.mock("@/components/security/PasswordCard", () => ({ default: () => <div>password</div> }));
vi.mock("@/components/security/ActiveSessionsCard", () => ({ default: () => <div>sessions</div> }));
vi.mock("@/components/security/CustomerDataAccessCard", () => ({ default: () => <div>customer-data-access</div> }));
vi.mock("@/components/AppLock", () => ({ AppLockRow: () => null }));
vi.mock("@/lib/api", () => ({
  confirmTwoFactorEnrollment: vi.fn(),
  disableTwoFactor: vi.fn(),
  getTwoFactorStatus: vi.fn(),
  regenerateRecoveryCodes: vi.fn(),
  startTwoFactorEnrollment: vi.fn(),
  listCustomerDataAccess: vi.fn(),
}));
import SecurityPage from "./page";

afterEach(cleanup);

// The customer-data access log is the shop's, so only an admin sees it; every
// other role still gets its own account security on this page.
describe("Settings > Security", () => {
  it("shows the customer data access log to an admin", () => {
    auth.user = { role: "admin", twoFactor: { enabled: false } };
    render(<SecurityPage />);
    expect(screen.getByText("customer-data-access")).toBeInTheDocument();
  });

  it("does not show it to any other role", () => {
    for (const role of ["branch", "order_manager", "viewer"]) {
      auth.user = { role, twoFactor: { enabled: false } };
      render(<SecurityPage />);
      expect(screen.queryByText("customer-data-access")).toBeNull();
      expect(screen.getByText("sessions")).toBeInTheDocument();
      cleanup();
    }
  });
});
