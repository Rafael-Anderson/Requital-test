import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import WhatsAppOrderConfirmationCard from "./WhatsAppOrderConfirmationCard";
import { ToastProvider } from "@/components/ui/Toast";
import type { WhatsAppOrderConfirmationSettings } from "@/lib/types";

afterEach(cleanup);
afterEach(() => vi.clearAllMocks());

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ApiError: actual.ApiError,
    getWhatsAppOrderConfirmation: vi.fn(),
    updateWhatsAppOrderConfirmation: vi.fn(),
    sendWhatsAppTestConfirmation: vi.fn(),
  };
});
import {
  ApiError,
  getWhatsAppOrderConfirmation,
  sendWhatsAppTestConfirmation,
  updateWhatsAppOrderConfirmation,
} from "@/lib/api";

const cfg: WhatsAppOrderConfirmationSettings = {
  enabled: false,
  templateName: null,
  templateLanguage: null,
  templateNameAr: null,
  templateLanguageAr: null,
  defaults: { templateName: "order_confirmation", templateLanguage: "en" },
  shopLanguage: "en",
  customerNotificationsOn: true,
  template: {
    category: "Utility",
    header: "Order confirmed",
    body: "Hi {{1}},\n\nThank you for your purchase! Your order number is {{2}}.\n\nWe'll start getting your order ready.\n\nEstimated delivery: {{3}}.\n\nWe will let you know when your order ships.",
    buttonText: "Visit order details",
    buttonUrl: "https://shop.requital.io/orders/{{1}}",
    buttonUrlExample: "https://shop.requital.io/orders/3F2A",
  },
};

function renderCard() {
  return render(
    <ToastProvider>
      <WhatsAppOrderConfirmationCard hasCredentials />
    </ToastProvider>,
  );
}

describe("WhatsAppOrderConfirmationCard", () => {
  it("shows the exact template to create, with the shop's tracking URL", async () => {
    vi.mocked(getWhatsAppOrderConfirmation).mockResolvedValue(cfg);
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole("button", { name: /Template setup/ }));
    const guide = screen.getByTestId("wa-template-guide");
    expect(guide).toHaveTextContent("Utility");
    expect(guide).toHaveTextContent("Order confirmed");
    expect(guide).toHaveTextContent("Estimated delivery: {{3}}.");
    expect(guide).toHaveTextContent("https://shop.requital.io/orders/{{1}}");
    expect(guide).toHaveTextContent("Dynamic");
  });

  it("saves the toggle and templates; empty names go back to the defaults", async () => {
    vi.mocked(getWhatsAppOrderConfirmation).mockResolvedValue(cfg);
    vi.mocked(updateWhatsAppOrderConfirmation).mockResolvedValue({ ...cfg, enabled: true });
    const user = userEvent.setup();
    renderCard();
    await screen.findByTestId("wa-order-confirmation-card");
    await user.click(screen.getByRole("switch", { name: /Send order confirmation on WhatsApp/ }));
    await user.type(screen.getByLabelText("Arabic template name (optional)"), "order_confirmation_ar");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(updateWhatsAppOrderConfirmation).toHaveBeenCalledWith({
        enabled: true,
        templateName: null,
        templateLanguage: null,
        templateNameAr: "order_confirmation_ar",
        templateLanguageAr: null,
      }),
    );
  });

  it("a permission error on the test send offers the fix-the-token guide", async () => {
    vi.mocked(getWhatsAppOrderConfirmation).mockResolvedValue(cfg);
    vi.mocked(sendWhatsAppTestConfirmation).mockRejectedValue(
      new ApiError("Meta blocked API access for this number or app.", 400, undefined, undefined, "api_access_blocked", {
        metaMessage: "API access blocked.",
        fbtraceId: "T1",
        code: 200,
        subcode: null,
        status: 403,
      }),
    );
    const user = userEvent.setup();
    renderCard();
    await user.type(await screen.findByLabelText("Send test confirmation to"), "+971501234567");
    await user.click(screen.getByRole("button", { name: "Send test confirmation" }));
    expect(await screen.findByTestId("wa-test-confirmation-error")).toHaveTextContent("blocked API access");
    await user.click(screen.getByRole("button", { name: "How to fix the token permissions" }));
    const g = screen.getByTestId("wa-permission-guide");
    expect(g).toHaveTextContent("System users");
    expect(g).toHaveTextContent("whatsapp_business_messaging and whatsapp_business_management");
    expect(g).toHaveTextContent("Never");
    expect(g).toHaveTextContent("Account quality");
  });

  it("warns while Notify customers via WhatsApp is off", async () => {
    vi.mocked(getWhatsAppOrderConfirmation).mockResolvedValue({ ...cfg, customerNotificationsOn: false });
    renderCard();
    expect(await screen.findByText(/Turn on "Notify customers via WhatsApp"/)).toBeInTheDocument();
  });
});
