import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BusinessInformationPage from "./page";
import { ToastProvider } from "@/components/ui/Toast";
import { getShop, updateShop } from "@/lib/api";
import type { Shop } from "@/lib/types";

vi.mock("@/lib/api", () => ({
  getShop: vi.fn(),
  updateShop: vi.fn(),
  uploadShopLogo: vi.fn(),
  getPublishReadiness: vi.fn().mockResolvedValue({ ready: true, missing: [] }),
  getWhatsAppSettings: vi.fn().mockResolvedValue({ hasCredentials: false, maskedCredentials: null }),
  setWhatsAppCredentials: vi.fn(),
  clearWhatsAppCredentials: vi.fn(),
  resolveImageUrl: (path: string | null | undefined) => path || null,
  storefrontUrlFor: () => "https://example.com",
}));

const baseShop = {
  id: 1,
  name: "Jane's Flowers",
  subdomain: "janes-flowers",
  published: true,
  currency: "AED",
  displayName: null,
  legalName: null,
  trademarkFormat: "brand",
  logoUrl: null,
  email: null,
  whatsappCountryCode: "+971",
  whatsappNumber: null,
  description: null,
  country: null,
  address: null,
  timezone: "Asia/Dubai",
  notifyWhatsapp: false,
  notifyCustomersWhatsapp: false,
  notifyEmail: false,
  notifyAbandonedCart: false,
  abandonedCartWindowMinutes: 60,
  notifyLowStockDigest: false,
  autoDeductIngredientStock: true,
  productEditorMode: "simple",
} as unknown as Shop;

function renderPage() {
  return render(
    <ToastProvider>
      <BusinessInformationPage />
    </ToastProvider>,
  );
}

describe("Business Information after the notification, stock and editor settings moved", () => {
  it("says where they went", async () => {
    vi.mocked(getShop).mockResolvedValue(baseShop);
    renderPage();
    expect(await screen.findByRole("link", { name: "Notifications" })).toHaveAttribute("href", "/settings/notifications");
    expect(screen.getByRole("link", { name: /Products and stock/ })).toHaveAttribute("href", "/settings/selling/products-stock");
    expect(screen.queryByText("Product Editor")).not.toBeInTheDocument();
  });

  it("does not send the moved keys when saving what is left", async () => {
    const user = userEvent.setup();
    vi.mocked(getShop).mockResolvedValue(baseShop);
    vi.mocked(updateShop).mockResolvedValue(baseShop);
    renderPage();
    await user.click(await screen.findByText("Save changes"));
    await waitFor(() => expect(updateShop).toHaveBeenCalled());
    const sent = vi.mocked(updateShop).mock.calls[0][0] as Record<string, unknown>;
    for (const moved of ["notifyEmail", "notifyAbandonedCart", "abandonedCartWindowMinutes", "notifyLowStockDigest", "notifyDailySalesSummary", "notifyWeeklyDigest", "autoDeductIngredientStock", "productEditorMode"]) {
      expect(sent, moved).not.toHaveProperty(moved);
    }
  });
});
