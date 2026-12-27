import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import OrderDetailModal from "./OrderDetailModal";
import { ToastProvider } from "@/components/ui/Toast";
import type { Order } from "@/lib/types";

afterEach(cleanup);

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { role: "admin" } }),
}));

vi.mock("@/lib/api", () => ({
  getMoneyBack: () => Promise.resolve({ currency: "AED", owed: "0.00", paid: null, costsNow: "0.00", gateway: null, given: [] }),
  getOrderDeliveryPhoto: vi.fn().mockResolvedValue({ photo: null }),
  getOrder: vi.fn(),
  getShopBasics: vi.fn(),
  getSliderStatus: vi.fn().mockResolvedValue({ enabled: false }),
  cancelOrder: vi.fn(),
  createExternalDelivery: vi.fn(),
  updateExternalDelivery: vi.fn(),
  updateOrderDeliveryFee: vi.fn(),
  updateOrderStatus: vi.fn(),
  getOrderReturns: vi.fn().mockResolvedValue([]),
  createOrderReturn: vi.fn(),
  getOrderHistory: vi.fn().mockResolvedValue([]),
  getShopifyOrderInfo: vi.fn().mockResolvedValue({
    orderName: "#1042",
    shopifyOrderId: "5550001",
    adminUrl: "https://admin.shopify.com/store/rose/orders/5550001",
    financialStatus: "paid",
    fulfillmentStatus: null,
    gatewayNames: null,
    noteAttributes: [],
    updatedInShopifyAt: null,
    cancelledInShopifyAt: null,
    writebacks: [],
  }),
  retryShopifyWriteback: vi.fn(),
  resolveImageUrl: (p: string) => p,
}));
import { cancelOrder, getOrder, getShopBasics, updateExternalDelivery } from "@/lib/api";

function fakeOrder(): Order {
  return {
    id: 42,
    shopOrderNumber: 3,
    currency: "AED",
    outletId: 1,
    customerName: "Jane Shopper",
    customerPhone: "0501234567",
    customerEmail: null,
    customerAddress: "123 Street",
    area: null,
    deliveryDate: null,
    deliveryTimeSlot: null,
    deliveryNotes: null,
    receiverMessage: null,
    channel: "storefront",
    orderType: "delivery",
    status: "confirmed",
    paymentStatus: "paid",
    paymentMethod: null,
    cashCollectedAt: null,
    cashCollectedBy: null,
    cashCollectedByName: null,
    deliveryFee: "10",
    total: "60",
    createdAt: new Date().toISOString(),
    trackingToken: null,
    paymentLinkToken: null,
    paymentLinkExpiresAt: null,
    orderitem: [],
    externaldelivery: {
      id: 1,
      currency: "AED",
      orderId: 42,
      carrier: "Careem",
      vehicleType: null,
      price: "20",
      destination: "123 Street",
      status: "pending",
      createdAt: new Date().toISOString(),
      provider: "manual",
      sliderOrderNumber: null,
      trackingUrl: null,
      driverName: null,
      driverPhone: null,
      driverLat: null,
      driverLng: null,
      estimatedDeliveryMinutes: null,
    },
  } as Order;
}

describe("OrderDetailModal — external delivery status picker", () => {
  it("renders the status picker as a Combobox, not a native select", async () => {
    vi.mocked(getOrder).mockResolvedValue(fakeOrder());
    vi.mocked(getShopBasics).mockResolvedValue({ taxDisplayText: null } as never);
    render(<ToastProvider><OrderDetailModal orderId={42} onClose={vi.fn()} /></ToastProvider>);

    await waitFor(() => expect(screen.getByRole("combobox")).toBeInTheDocument());
    expect(document.querySelector("select")).not.toBeInTheDocument();
  });

  it("selecting a new status calls updateExternalDelivery", async () => {
    const user = userEvent.setup();
    vi.mocked(getOrder).mockResolvedValue(fakeOrder());
    vi.mocked(getShopBasics).mockResolvedValue({ taxDisplayText: null } as never);
    vi.mocked(updateExternalDelivery).mockResolvedValue({} as never);
    render(<ToastProvider><OrderDetailModal orderId={42} onClose={vi.fn()} /></ToastProvider>);

    await waitFor(() => expect(screen.getByRole("combobox")).toBeInTheDocument());
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "delivered" }));

    await waitFor(() => {
      expect(updateExternalDelivery).toHaveBeenCalledWith(42, { status: "delivered" });
    });
  });
});

describe("OrderDetailModal — order identifier", () => {
  it("the cancel confirmation names the per-shop order number, not the global id", async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, "confirm");
    vi.mocked(getOrder).mockResolvedValue({ ...fakeOrder(), status: "pending" } as Order);
    vi.mocked(getShopBasics).mockResolvedValue({ taxDisplayText: null } as never);
    render(<ToastProvider><OrderDetailModal orderId={42} onClose={vi.fn()} /></ToastProvider>);

    await user.click(await screen.findByRole("button", { name: /cancel order/i }));
    const dialog = await screen.findByRole("dialog", { name: /Cancel order #3\?/ });
    expect(dialog.textContent).not.toContain("#42");
    expect(dialog.textContent).toContain("Any decremented stock will be restored.");
    // A website order has no Shopify option, and no native dialog was opened.
    expect(screen.queryByRole("checkbox", { name: "Also cancel in Shopify" })).toBeNull();
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});

describe("OrderDetailModal: Shopify orders", () => {
  it("cancel asks about Shopify (off by default) instead of a browser confirm; items and fee are not editable; the Shopify panel shows", async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, "confirm");
    vi.mocked(cancelOrder).mockResolvedValue({ ...fakeOrder(), status: "cancelled" } as Order);
    vi.mocked(getOrder).mockResolvedValue({ ...fakeOrder(), channel: "shopify", status: "pending" } as unknown as Order);
    vi.mocked(getShopBasics).mockResolvedValue({ taxDisplayText: null } as never);
    render(<ToastProvider><OrderDetailModal orderId={42} onClose={vi.fn()} /></ToastProvider>);

    expect(await screen.findByTestId("shopify-order-panel")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /edit items/i })).toBeNull();
    await user.click(screen.getByRole("button", { name: /cancel order/i }));
    expect(confirmSpy).not.toHaveBeenCalled();
    const box = screen.getByRole("checkbox", { name: "Also cancel in Shopify" }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    const buttons = screen.getAllByRole("button", { name: "Cancel order" });
    await user.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(cancelOrder).toHaveBeenCalledWith(42, { alsoCancelInShopify: false }));
    confirmSpy.mockRestore();
  });
});

describe("OrderDetailModal: money summary of a marketplace order", () => {
  const line = (id: number, price: string, quantity: number) =>
    ({ id, productId: id, productName: `P${id}`, priceAtPurchase: price, quantity }) as unknown as Order["orderitem"][number];
  const show = (over: Partial<Order>) => {
    vi.mocked(getShopBasics).mockResolvedValue({} as never);
    vi.mocked(getOrder).mockResolvedValue({
      ...fakeOrder(),
      channel: "talabat",
      currency: "KWD",
      externaldelivery: null,
      deliveryFee: null,
      orderitem: [line(1, "8", 3), line(2, "9", 3)],
      ...over,
    } as never);
    render(
      <ToastProvider>
        <OrderDetailModal orderId={42} onClose={() => {}} />
      </ToastProvider>,
    );
  };

  it("never shows a negative delivery fee: it shows the difference and warns staff", async () => {
    show({ total: "17" });
    expect(await screen.findByText("Difference from the items")).toBeInTheDocument();
    expect(screen.queryByText("Delivery fee")).toBeNull();
    expect(screen.getByText(/lower than the items on this order. Its total was kept/)).toBeInTheDocument();
  });

  it("a discount explains a lower total, so nothing is flagged", async () => {
    show({ total: "46", discountAmount: "5" });
    expect(await screen.findByText("Discount")).toBeInTheDocument();
    expect(screen.queryByText("Difference from the items")).toBeNull();
  });
});
