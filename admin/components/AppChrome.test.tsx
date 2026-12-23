import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));
vi.mock("@/components/TopBar", () => ({ default: () => null }));
vi.mock("@/components/CountryBanner", () => ({ default: () => null }));
vi.mock("@/components/EmailVerificationBanner", () => ({ default: () => null }));
vi.mock("@/components/ImpersonationBanner", () => ({ default: () => null }));
vi.mock("@/components/MapsHealthBanner", () => ({ default: () => <div data-testid="maps-banner" /> }));
vi.mock("@/components/NewOrderBanner", () => ({ default: () => null }));
vi.mock("@/components/CommandPalette", () => ({ default: () => null }));
vi.mock("@/components/riders/RiderAlerts", () => ({ default: () => null }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { id: 1, role: "admin", name: "A" }, loading: false }) }));
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<object>()), getOrderCounts: vi.fn(() => new Promise(() => {})) }));
import AppChrome from "./AppChrome";

afterEach(cleanup);

describe("AppChrome", () => {
  it("uses a 16px gutter on phones and keeps 48px from md up", () => {
    const { container } = render(<AppChrome><p>x</p></AppChrome>);
    const main = container.querySelector("main")!;
    expect(main.className).toMatch(/\bpx-4\b/);
    expect(main.className).toMatch(/\bmd:px-12\b/);
    expect(main.className).not.toMatch(/(^|\s)px-12\b/);
  });

  it("mounts the merchant-only Maps health banner in the shared chrome (F9)", () => {
    const { getByTestId } = render(<AppChrome><p>x</p></AppChrome>);
    expect(getByTestId("maps-banner")).toBeInTheDocument();
  });
});
