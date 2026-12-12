import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";

vi.mock("@/lib/api", () => ({
  getMerchantFeed: vi.fn(),
  validateMerchantFeed: vi.fn(),
  setMerchantFeedToken: vi.fn(),
}));
vi.mock("@/lib/dialogs", () => ({ confirmDialog: vi.fn().mockResolvedValue(true) }));
import { getMerchantFeed, setMerchantFeedToken, validateMerchantFeed } from "@/lib/api";
import GoogleMerchantPage from "./page";

afterEach(cleanup);
afterEach(() => vi.clearAllMocks());

const status = {
  feedUrl: "https://acme.requital.io/feeds/google-merchant.xml",
  tokenRequired: false,
  published: true,
  currency: "AED",
  itemCount: 42,
  lastGeneratedAt: "2026-12-12T08:00:00.000Z",
  excluded: [{ productId: 7, name: "Free Sample", reason: "Price is zero" }],
};

function renderPage() {
  return render(
    <ToastProvider>
      <GoogleMerchantPage />
    </ToastProvider>,
  );
}

describe("Google Merchant Center page", () => {
  it("shows the feed URL, item count, excluded products and the setup guide", async () => {
    vi.mocked(getMerchantFeed).mockResolvedValue(status);
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByTestId("merchant-feed-url")).toHaveTextContent(status.feedUrl);
    expect(screen.getByTestId("merchant-feed-count")).toHaveTextContent("42");
    expect(screen.getByTestId("merchant-feed-excluded")).toHaveTextContent("Free Sample");
    expect(screen.getByTestId("merchant-feed-excluded")).toHaveTextContent("Price is zero");
    await user.click(screen.getByRole("button", { name: /How to add it to Merchant Center/ }));
    const guide = screen.getByTestId("merchant-feed-guide");
    expect(guide).toHaveTextContent("Add products from a file");
    expect(guide).toHaveTextContent("Enter a link to your file");
    expect(guide).toHaveTextContent("Daily");
    expect(guide).toHaveTextContent("United Arab Emirates");
    expect(guide).toHaveTextContent("verify and claim");
  });

  it("Validate feed shows per-item problems", async () => {
    vi.mocked(getMerchantFeed).mockResolvedValue(status);
    vi.mocked(validateMerchantFeed).mockResolvedValue({
      itemCount: 42,
      lastGeneratedAt: status.lastGeneratedAt,
      ok: false,
      problems: [{ id: "12_3", problems: ["image_link is not an absolute https URL"] }],
      shopProblems: [],
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Validate feed" }));
    expect(await screen.findByTestId("merchant-feed-validation")).toHaveTextContent(
      "Item 12_3: image_link is not an absolute https URL",
    );
  });

  it("turning the token on asks first and shows the new URL", async () => {
    vi.mocked(getMerchantFeed).mockResolvedValue(status);
    vi.mocked(setMerchantFeedToken).mockResolvedValue({
      ...status,
      tokenRequired: true,
      feedUrl: `${status.feedUrl}?token=0123456789abcdef0123456789abcdef`,
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("switch", { name: "Require a secret token" }));
    await waitFor(() => expect(setMerchantFeedToken).toHaveBeenCalledWith(true));
    expect(await screen.findByTestId("merchant-feed-url")).toHaveTextContent("?token=");
  });
});
