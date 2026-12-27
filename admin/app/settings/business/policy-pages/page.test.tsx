import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";
import PolicyPagesSettingsPage from "./page";

afterEach(cleanup);

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/settings/business/policy-pages" }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { role: "admin" } }) }));
vi.mock("@/lib/api", () => ({
  getShopBasics: vi.fn().mockResolvedValue({ subdomain: "petals", domainType: "subdomain", customDomain: null }),
  storefrontUrlFor: () => "https://petals.requital.io",
  getPolicyPages: vi.fn(),
  updatePolicyPage: vi.fn(),
  getShop: vi.fn().mockResolvedValue({ name: "Petals", displayName: null, email: "hi@petals.test", whatsappNumber: null, address: null, country: "United Arab Emirates" }),
}));
import { getPolicyPages, getShopBasics, updatePolicyPage } from "@/lib/api";

const ALL_TYPES = ["TERMS", "PRIVACY", "REFUND", "PAYMENT", "SHIPPING"] as const;

function allPages(overrides: Partial<Record<(typeof ALL_TYPES)[number], string>> = {}) {
  return ALL_TYPES.map((type) => ({
    type,
    content: overrides[type] ?? "",
    updatedAt: overrides[type] ? "2026-01-01T00:00:00.000Z" : null,
  }));
}

describe("PolicyPagesSettingsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders a nav entry for all 5 fixed policy types", async () => {
    vi.mocked(getPolicyPages).mockResolvedValue(allPages({ TERMS: "<p>Terms content</p>" }));
    render(
      <ToastProvider>
        <PolicyPagesSettingsPage />
      </ToastProvider>,
    );

    for (const label of ["Terms & Conditions", "Privacy Policy", "Refund & Return Policy", "Payment Policy", "Shipping & Delivery Policy"]) {
      await waitFor(() => expect(screen.getAllByText(label).length).toBeGreaterThan(0));
    }
  });

  it("save calls updatePolicyPage with the selected type and edited content", async () => {
    const user = userEvent.setup();
    vi.mocked(getPolicyPages).mockResolvedValue(allPages());
    vi.mocked(updatePolicyPage).mockResolvedValue({
      type: "TERMS",
      content: "<p>Updated</p>",
      updatedAt: "2026-01-02T00:00:00.000Z",
    });
    render(
      <ToastProvider>
        <PolicyPagesSettingsPage />
      </ToastProvider>,
    );

    await waitFor(() => expect(screen.getAllByText("Terms & Conditions").length).toBeGreaterThan(0));
    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(updatePolicyPage).toHaveBeenCalledWith("TERMS", "", { metaTitle: "", metaDescription: "" });
    });
  });

  it("puts a first draft in the editor without saving it, and takes a new shop on to the next page", async () => {
    vi.mocked(getShopBasics).mockResolvedValue({ subdomain: "petals", domainType: "subdomain", customDomain: null, gettingReady: true } as never);
    vi.mocked(getPolicyPages).mockResolvedValue(allPages() as never);
    vi.mocked(updatePolicyPage).mockImplementation(async (type, content) => ({ id: 1, type, content, updatedAt: "2026-01-01T00:00:00.000Z" }) as never);
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <PolicyPagesSettingsPage />
      </ToastProvider>,
    );
    await user.click(await screen.findByRole("button", { name: "Write a first draft" }));
    expect(await screen.findByText(/not legal advice/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Write a first draft" })).not.toBeInTheDocument();
    expect(updatePolicyPage).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updatePolicyPage).toHaveBeenCalledWith("TERMS", expect.stringContaining("Petals"), expect.anything()));
    expect(await screen.findByRole("heading", { name: "Privacy Policy" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Write a first draft" })).toBeInTheDocument();
  });
});
