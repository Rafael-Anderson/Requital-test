import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { abandonedCartWhatsApp, listAbandonedCarts } from "@/lib/api";
import type { AbandonedCart } from "@/lib/types";
import AbandonedCartsPage from "./page";

vi.mock("@/components/BranchBar", () => ({ default: () => null }));
vi.mock("@/components/OrdersTabs", () => ({ default: () => null }));
vi.mock("@/lib/api", () => ({ listAbandonedCarts: vi.fn(), abandonedCartWhatsApp: vi.fn() }));
const toast = vi.fn();
vi.mock("@/components/ui/Toast", () => ({ useToast: () => toast }));

const cart = (over: Partial<AbandonedCart>): AbandonedCart => ({
  id: 1,
  customerName: "Sara",
  customerPhone: "+971501112222",
  customerEmail: null,
  items: [{ name: "Red Roses", variantLabel: "Large", quantity: 2 }],
  cartValue: "200.00",
  currency: "AED",
  unpaid: { method: "tabby", total: "215.00", currency: "AED", at: new Date().toISOString(), open: false },
  whatsappOpenedAt: null,
  capturedAt: new Date().toISOString(),
  recoveryEmailSentAt: null,
  recoveredOrderId: null,
  recoveredOrderNumber: null,
  ...over,
});
const show = async (...carts: AbandonedCart[]) => {
  vi.mocked(listAbandonedCarts).mockResolvedValue(carts);
  render(<AbandonedCartsPage />);
  await waitFor(() => expect(screen.getAllByText(carts[0].customerName).length).toBeGreaterThan(0));
};
// One button in the phone's list and one in the table; only one of them is ever visible.
const press = () => act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "Send on WhatsApp" })[1]));

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Abandoned carts", () => {
  it("says who did not finish paying, for what, how much and how", async () => {
    await show(cart({}));
    const row = screen.getAllByRole("row")[1];
    expect(row).toHaveTextContent("Did not finish paying, Tabby");
    expect(row).toHaveTextContent("2x Red Roses (Large)");
    expect(row).toHaveTextContent("215");
    expect(row).not.toHaveTextContent("may still be open");
  });

  it("offers WhatsApp only to someone without an email who has not ordered", async () => {
    await show(cart({ customerEmail: "sara@example.com" }), cart({ id: 2, recoveredOrderId: 9, recoveredOrderNumber: 4 }), cart({ id: 3, recoveryEmailSentAt: new Date().toISOString() }));
    expect(screen.queryByRole("button", { name: /WhatsApp/ })).toBeNull();
    expect(screen.getAllByRole("row")[2]).not.toHaveTextContent("Did not finish paying");
    expect(screen.getAllByRole("row")[2]).toHaveTextContent("Yes (#4)");
  });

  it("opens WhatsApp with the message ready, and sends nothing", async () => {
    const tab = { opener: window } as unknown as Window;
    const open = vi.spyOn(window, "open").mockReturnValue(tab);
    vi.mocked(abandonedCartWhatsApp).mockResolvedValue({ phone: "+971501112222", message: "Hi Sara: https://x.test/r" });
    await show(cart({}));
    await press();
    expect(open).toHaveBeenCalledWith("https://wa.me/971501112222?text=Hi%20Sara%3A%20https%3A%2F%2Fx.test%2Fr", "_blank");
    expect(tab.opener).toBeNull();
    expect(listAbandonedCarts).toHaveBeenCalledTimes(2);
  });

  it("gives a link to press when the browser blocks the new tab", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    vi.mocked(abandonedCartWhatsApp).mockResolvedValue({ phone: "+971501112222", message: "Hi" });
    await show(cart({}));
    await press();
    expect(screen.getByRole("link", { name: "Open WhatsApp" }).getAttribute("href")).toBe("https://wa.me/971501112222?text=Hi");
  });

  it("says why when they are still paying or have ordered", async () => {
    const open = vi.spyOn(window, "open");
    vi.mocked(abandonedCartWhatsApp).mockRejectedValue(new Error("This customer has already ordered."));
    await show(cart({}));
    await press();
    expect(toast).toHaveBeenCalledWith("This customer has already ordered.", "error");
    expect(open).not.toHaveBeenCalled();
  });
});
