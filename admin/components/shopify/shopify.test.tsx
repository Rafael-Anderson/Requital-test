import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ShopifyOrderInfo, ShopifyStatus, ShopifyStore } from "@/lib/types";

const api = vi.hoisted(() => ({
  connectShopify: vi.fn(),
  disconnectShopify: vi.fn(),
  getShopifyStatus: vi.fn(),
  listOutlets: vi.fn(),
  syncShopify: vi.fn(),
  updateShopifySettings: vi.fn(),
  getShopifyOrderInfo: vi.fn(),
  retryShopifyWriteback: vi.fn(),
  cancelOrder: vi.fn(),
}));
vi.mock("@/lib/api", () => api);
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/Toast", () => ({ useToast: () => toast }));

import ShopifyCard, { looksLikeShopDomain } from "./ShopifyCard";
import CancelOrderDialog, { type CancellableOrder } from "@/components/orders/CancelOrderDialog";
import ShopifyOrderPanel, { financialLabel } from "./ShopifyOrderPanel";

const store = (over: Partial<ShopifyStore> = {}): ShopifyStore => ({
  shopDomain: "rose-garden.myshopify.com",
  shopName: "Rose Garden",
  status: "connected",
  scopes: ["write_orders", "write_merchant_managed_fulfillment_orders"],
  connectedAt: "2026-11-20T10:00:00.000Z",
  disconnectedAt: null,
  lastSyncAt: "2026-11-28T10:00:00.000Z",
  notifyCustomerOnFulfil: false,
  backfill: { status: "done", imported: 12, skipped: 3, failed: 0, startedAt: null, finishedAt: null, error: null },
  ...over,
});
const status = (s: Partial<ShopifyStatus> = {}): ShopifyStatus => ({ enabled: true, available: true, store: null, ...s });

beforeEach(() => {
  vi.clearAllMocks();
  api.listOutlets.mockResolvedValue([]);
});
afterEach(cleanup);

describe("ShopifyCard", () => {
  it("shows Coming soon, and nothing to press, when the platform app is not configured", () => {
    render(<ShopifyCard initial={status({ available: false })} />);
    expect(screen.getByText("Coming soon")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
  });

  it("connects: refuses a non-myshopify address, then sends the merchant to Shopify", async () => {
    const assign = vi.fn();
    Object.defineProperty(window, "location", { value: { ...window.location, set href(v: string) { assign(v); } }, configurable: true });
    api.connectShopify.mockResolvedValue({ authorizeUrl: "https://rose-garden.myshopify.com/admin/oauth/authorize?x=1" });
    render(<ShopifyCard initial={status()} />);
    const input = screen.getByLabelText("Shopify store address");
    await userEvent.type(input, "www.rosegarden.com");
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(screen.getByText(/ending in \.myshopify\.com/)).toBeTruthy();
    expect(api.connectShopify).not.toHaveBeenCalled();
    await userEvent.clear(input);
    await userEvent.type(input, "rose-garden");
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://rose-garden.myshopify.com/admin/oauth/authorize?x=1"));
    expect(api.connectShopify).toHaveBeenCalledWith("rose-garden", undefined);
  });

  it("connected: status, store, scopes, import progress, notify toggle and Sync again", async () => {
    api.updateShopifySettings.mockResolvedValue(store({ notifyCustomerOnFulfil: true }));
    api.syncShopify.mockResolvedValue(store({ backfill: { ...store().backfill, status: "running", imported: 0, skipped: 0 } }));
    render(<ShopifyCard initial={status({ store: store() })} />);
    expect(screen.getByTestId("shopify-status").textContent).toBe("Connected");
    expect(screen.getByText("Rose Garden")).toBeTruthy();
    expect(screen.getByText(/write_orders, write_merchant_managed_fulfillment_orders/)).toBeTruthy();
    expect(screen.getByTestId("shopify-backfill").textContent).toMatch(/12 imported, 3 already here/);
    await userEvent.click(screen.getByRole("switch", { name: "Notify customer when fulfilled" }));
    expect(api.updateShopifySettings).toHaveBeenCalledWith(true);
    await userEvent.click(screen.getByRole("button", { name: /Sync again/ }));
    await waitFor(() => expect(screen.getByTestId("shopify-backfill").textContent).toMatch(/Importing the last 60 days/));
    expect(screen.getByRole("button", { name: /Sync again/ }).hasAttribute("disabled")).toBe(true);
  });

  it("needs re-auth: a banner and Reconnect instead of Sync again", () => {
    render(<ShopifyCard initial={status({ store: store({ status: "needs_reauth" }) })} />);
    expect(screen.getByRole("alert").textContent).toMatch(/lost access/);
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Sync again/ })).toBeNull();
  });

  it("disconnect asks first and keeps the imported orders", async () => {
    api.disconnectShopify.mockResolvedValue({ disconnected: true });
    api.getShopifyStatus.mockResolvedValue(status({ store: store({ status: "disconnected" }) }));
    render(<ShopifyCard initial={status({ store: store() })} />);
    await userEvent.click(screen.getByRole("button", { name: /Disconnect/ }));
    expect(screen.getByText(/Orders already imported stay here/)).toBeTruthy();
    expect(api.disconnectShopify).not.toHaveBeenCalled();
    const buttons = screen.getAllByRole("button", { name: "Disconnect" });
    await userEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(api.disconnectShopify).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Connect" })).toBeTruthy());
  });

  it("opens the How to connect guide", async () => {
    render(<ShopifyCard initial={status()} />);
    await userEvent.click(screen.getByRole("button", { name: /How to connect/ }));
    expect(screen.getByTestId("shopify-guide-steps").querySelectorAll("li")).toHaveLength(4);
  });

  it("recognises store addresses", () => {
    expect(["rose", "rose.myshopify.com", "https://rose.myshopify.com/admin"].every(looksLikeShopDomain)).toBe(true);
    expect(["", "rose.com", "rose garden"].some(looksLikeShopDomain)).toBe(false);
  });
});

describe("CancelOrderDialog (the one cancel dialog)", () => {
  const order = (over: Partial<CancellableOrder> = {}): CancellableOrder => ({
    id: 42,
    shopOrderNumber: 12,
    customerName: "Mona",
    total: "105.00",
    currency: "AED",
    channel: "shopify",
    orderitem: [{ id: 1, productId: 1, productName: "Roses", quantity: 3, priceAtPurchase: "35.00" }],
    ...over,
  });

  it("Shopify order: 'Also cancel in Shopify' is off by default, says no refund, restock; sends no body", async () => {
    api.cancelOrder.mockResolvedValue({ id: 42 });
    const onCancelled = vi.fn();
    render(<CancelOrderDialog order={order()} onClose={() => {}} onCancelled={onCancelled} />);
    expect(screen.getByRole("dialog", { name: "Cancel order #12?" })).toBeTruthy();
    expect(screen.getByTestId("cancel-order-summary").textContent).toMatch(/Mona.*3.*105\.00/);
    expect(screen.getByText("Any decremented stock will be restored.")).toBeTruthy();
    const box = screen.getByRole("checkbox", { name: "Also cancel in Shopify" }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(screen.getByText(/does not refund/)).toBeTruthy();
    expect(screen.getByText(/back in Shopify's stock/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Cancel order" }));
    await waitFor(() => expect(api.cancelOrder).toHaveBeenCalledWith(42, { alsoCancelInShopify: false }));
    await waitFor(() => expect(onCancelled).toHaveBeenCalled());
  });

  it("sends alsoCancelInShopify true when ticked", async () => {
    api.cancelOrder.mockResolvedValue({ id: 42 });
    render(<CancelOrderDialog order={order()} onClose={() => {}} onCancelled={() => {}} />);
    await userEvent.click(screen.getByRole("checkbox", { name: "Also cancel in Shopify" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel order" }));
    await waitFor(() => expect(api.cancelOrder).toHaveBeenCalledWith(42, { alsoCancelInShopify: true }));
  });

  it("website order: same dialog without the Shopify option", async () => {
    api.cancelOrder.mockResolvedValue({ id: 42 });
    render(<CancelOrderDialog order={order({ channel: "storefront" })} onClose={() => {}} onCancelled={() => {}} />);
    expect(screen.getByText("Any decremented stock will be restored.")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Also cancel in Shopify" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Cancel order" }));
    await waitFor(() => expect(api.cancelOrder).toHaveBeenCalledWith(42, {}));
  });

  it("Keep order closes without cancelling", async () => {
    const onClose = vi.fn();
    render(<CancelOrderDialog order={order()} onClose={onClose} onCancelled={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Keep order" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.cancelOrder).not.toHaveBeenCalled();
  });
});

describe("ShopifyOrderPanel", () => {
  const info = (over: Partial<ShopifyOrderInfo> = {}): ShopifyOrderInfo => ({
    orderName: "#1042",
    shopifyOrderId: "5550001",
    adminUrl: "https://admin.shopify.com/store/rose-garden/orders/5550001",
    financialStatus: "partially_refunded",
    fulfillmentStatus: null,
    gatewayNames: "Cash on Delivery (COD)",
    noteAttributes: [{ name: "Gift wrap", value: "Yes" }],
    updatedInShopifyAt: null,
    cancelledInShopifyAt: null,
    writebacks: [],
    ...over,
  });

  it("shows the Shopify number linking to the merchant's Shopify admin, payment and attributes", async () => {
    api.getShopifyOrderInfo.mockResolvedValue(info());
    render(<ShopifyOrderPanel orderId={7} canRetry />);
    const link = (await screen.findByRole("link", { name: /#1042/ })) as HTMLAnchorElement;
    expect(link.href).toBe("https://admin.shopify.com/store/rose-garden/orders/5550001");
    expect(link.rel).toContain("noopener");
    expect(screen.getByText("Partially refunded")).toBeTruthy();
    expect(screen.getByText("Gift wrap")).toBeTruthy();
    expect(screen.queryByTestId("shopify-updated-badge")).toBeNull();
    expect(screen.queryByTestId("shopify-customer-data-removed")).toBeNull();
  });

  it("marks an order whose customer data Shopify asked to delete", async () => {
    api.getShopifyOrderInfo.mockResolvedValue(info({ customerDataRemovedAt: "2026-11-29T10:00:00.000Z", noteAttributes: [] }));
    render(<ShopifyOrderPanel orderId={7} canRetry />);
    const note = await screen.findByTestId("shopify-customer-data-removed");
    expect(note.textContent).toContain("Customer data removed (Shopify privacy request)");
  });

  it("shows Updated in Shopify, and Not synced with a Retry that only staff who may act get", async () => {
    api.getShopifyOrderInfo.mockResolvedValue(
      info({
        updatedInShopifyAt: "2026-11-28T09:00:00.000Z",
        writebacks: [{ kind: "fulfill", status: "failed", attempts: 6, lastError: "Shopify API error (HTTP 500)", syncedAt: null, updatedAt: "2026-11-28T09:00:00.000Z" }],
      }),
    );
    api.retryShopifyWriteback.mockResolvedValue({ status: "synced" });
    const { unmount } = render(<ShopifyOrderPanel orderId={7} canRetry />);
    expect(await screen.findByTestId("shopify-updated-badge")).toBeTruthy();
    expect(screen.getByTestId("shopify-sync-fulfill").textContent).toBe("Not synced to Shopify");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(api.retryShopifyWriteback).toHaveBeenCalledWith(7, "fulfill");
    unmount();
    render(<ShopifyOrderPanel orderId={7} canRetry={false} />);
    await screen.findByTestId("shopify-sync-fulfill");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("labels Shopify payment statuses", () => {
    expect(["paid", "pending", "refunded", "voided", null].map(financialLabel)).toEqual(["Paid", "Pending", "Refunded", "Voided", "Unknown"]);
  });
});
