import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UdoraConnection, UdoraLink, UdoraOrderPanel as Panel, UdoraPreview, UdoraView } from "@/lib/types";
import { answerConfirm } from "@/test-helpers/dialogs";

const api = vi.hoisted(() => {
  class ApiError extends Error {
    constructor(
      message: string,
      public status: number,
      public code?: string,
      public fieldErrors?: Record<string, string>,
    ) {
      super(message);
    }
  }
  return {
    ApiError,
    addUdoraConnection: vi.fn(),
    disconnectUdora: vi.fn(),
    getUdora: vi.fn(),
    linkUdoraShop: vi.fn(),
    listOutlets: vi.fn(),
    listUdoraShops: vi.fn(),
    replaceUdoraCredentials: vi.fn(),
    syncUdoraLink: vi.fn(),
    testUdora: vi.fn(),
    unlinkUdoraShop: vi.fn(),
    updateUdoraLink: vi.fn(),
    previewUdoraLink: vi.fn(),
    udoraWebhookUrl: (p: string) => `https://api.requital.io${p}`,
    getUdoraOrderPanel: vi.fn(),
    retryUdoraWriteback: vi.fn(),
    uploadUdoraPhoto: vi.fn(),
    cancelOrder: vi.fn(),
  };
});
vi.mock("@/lib/api", () => api);
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/Toast", () => ({ useToast: () => toast }));

import UdoraCard from "./UdoraCard";
import UdoraOrderPanel from "./UdoraOrderPanel";
import UdoraPreviewModal from "./UdoraPreviewModal";
import CancelOrderDialog, { type CancellableOrder } from "@/components/orders/CancelOrderDialog";

const PATH = "/udora/webhook/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd";

const link = (over: Partial<UdoraLink> = {}): UdoraLink => ({
  id: 7,
  udoraShopId: 1123,
  udoraShopName: "Rose Garden",
  displayName: null,
  name: "Rose Garden",
  currency: "AED",
  outletId: 1,
  outletName: "Main",
  writeBackEnabled: false,
  lastSyncAt: null,
  lastError: null,
  ...over,
});

const conn = (over: Partial<UdoraConnection> = {}): UdoraConnection => ({
  id: 3,
  credentialStatus: null,
  credentialStatusAt: null,
  throttledUntil: null,
  hasWebhookSecret: false,
  webhookPath: PATH,
  lastWebhookAt: null,
  lastError: null,
  holdingShopCount: 1,
  connectedAt: "2026-12-01T10:00:00.000Z",
  links: [link()],
  ...over,
});

const view = (connections: UdoraConnection[]): UdoraView => ({ available: true, connections });

const panel = (over: Partial<Panel> = {}): Panel => ({
  udoraOrderId: 98765,
  udoraShopId: 1123,
  udoraShopName: "Marina",
  managedInUdora: true,
  status: { code: 1, label: "New" },
  deliveryType: { code: 2, label: "Seller's own delivery" },
  timeType: { code: 2, label: "Within a time interval" },
  deliveryFrom: "2026-12-01T14:00:00.000Z",
  deliveryTo: "2026-12-01T16:00:00.000Z",
  courierInfo: "Call at the gate",
  recipientNamePending: "Omar",
  photoBeforeUrl: null,
  photoAfterUrl: null,
  cancelledOnUdoraAt: null,
  finishedOnUdoraAt: null,
  writeBackEnabled: false,
  refuseReasons: [
    { code: 1, label: "Product is out of stock" },
    { code: 6, label: "Other reason" },
  ],
  writebacks: [],
  hasDriverProofPhoto: false,
  ...over,
});

const order: CancellableOrder = {
  id: 55,
  shopOrderNumber: 12,
  customerName: "Layla",
  total: "301.00",
  currency: "AED",
  channel: "udora",
};

beforeEach(() => {
  vi.clearAllMocks();
  api.listOutlets.mockResolvedValue([
    { id: 1, name: "Main" },
    { id: 2, name: "Jumeirah" },
  ]);
});
afterEach(cleanup);

describe("UdoraCard", () => {
  it("no connection: the connect form with paste hints; no webhook box", () => {
    render(<UdoraCard initial={view([])} />);
    expect(screen.getByTestId("udora-status").textContent).toBe("Not connected");
    expect(screen.getByLabelText("API token").getAttribute("type")).toBe("password");
    expect(screen.getAllByPlaceholderText("Paste from your Udora seller account.").length).toBe(2);
    expect(screen.queryByText(/Copy to your Udora seller dashboard/)).toBeNull();
  });

  it("connecting shows the server's field errors, then the connection with its linked shop; the token is cleared", async () => {
    api.addUdoraConnection.mockRejectedValueOnce(
      new api.ApiError("API token looks like a web address.", 400, undefined, { apiToken: "API token looks like a web address." }),
    );
    render(<UdoraCard initial={view([])} />);
    await userEvent.type(screen.getByLabelText("API token"), "https://apis.udora.com");
    await userEvent.click(screen.getByRole("button", { name: /Connect/ }));
    await waitFor(() => expect(screen.getAllByText("API token looks like a web address.").length).toBeGreaterThan(0));
    api.addUdoraConnection.mockResolvedValueOnce({ connectionId: 3, shops: [] });
    api.getUdora.mockResolvedValueOnce(view([conn()]));
    fireEvent.change(screen.getByLabelText("API token"), { target: { value: "eyJhbGciOiJIUzI1NiJ9.payload.sig" } });
    await userEvent.click(screen.getByRole("button", { name: /Connect/ }));
    await waitFor(() => expect(screen.getByTestId("udora-status").textContent).toBe("1 shop linked"));
    expect(api.addUdoraConnection).toHaveBeenLastCalledWith({ apiToken: "eyJhbGciOiJIUzI1NiJ9.payload.sig" });
    expect(screen.queryByLabelText("API token")).toBeNull();
    expect(screen.getByText(`https://api.requital.io${PATH}`)).toBeTruthy();
  });

  it("several connections and shops: each shop row with name, branch and its own write-back switch (OFF)", () => {
    render(
      <UdoraCard
        initial={view([
          conn(),
          conn({ id: 4, webhookPath: `${PATH.slice(0, -4)}wxyz`, links: [link({ id: 8, udoraShopId: 2, name: "Marina", displayName: "Marina" }), link({ id: 9, udoraShopId: 3, name: "JBR" })] }),
        ])}
      />,
    );
    expect(screen.getAllByTestId("udora-connection")).toHaveLength(2);
    expect(screen.getAllByTestId("udora-link-row")).toHaveLength(3);
    expect(screen.getByTestId("udora-status").textContent).toBe("3 shops linked");
    const switches = screen.getAllByRole("switch");
    expect(switches).toHaveLength(3);
    expect(switches.every((s) => s.getAttribute("aria-checked") === "false")).toBe(true);
    expect(screen.getAllByText(/Off \(read-only\): orders are accepted and worked in Udora/)).toHaveLength(3);
  });

  it("write-back is per shop and asks first; declining changes nothing", async () => {
    api.updateUdoraLink.mockResolvedValue(view([conn({ links: [link({ writeBackEnabled: true })] })]));
    render(<UdoraCard initial={view([conn()])} />);
    const sw = screen.getByRole("switch", { name: "Write-back to Udora for Rose Garden" });
    await userEvent.click(sw);
    expect(await answerConfirm(false)).toMatch(/refuse it in Udora/);
    expect(api.updateUdoraLink).not.toHaveBeenCalled();
    await userEvent.click(sw);
    await answerConfirm(true);
    await waitFor(() => expect(api.updateUdoraLink).toHaveBeenCalledWith(7, { writeBackEnabled: true }));
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Write-back to Udora for Rose Garden" }).getAttribute("aria-checked")).toBe("true"),
    );
  });

  it("display name: saved trimmed; empty means Udora's own name (null)", async () => {
    api.updateUdoraLink.mockResolvedValue(view([conn({ links: [link({ displayName: "Marina", name: "Marina" })] })]));
    render(<UdoraCard initial={view([conn()])} />);
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "  Marina  " } });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.updateUdoraLink).toHaveBeenCalledWith(7, { displayName: "Marina" }));
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "" } });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.updateUdoraLink).toHaveBeenLastCalledWith(7, { displayName: null }));
  });

  it("link another shop: shops linked here or elsewhere cannot be picked; the chosen one is linked with its name and branch", async () => {
    api.listUdoraShops.mockResolvedValue([
      { shopId: 1123, name: "Rose Garden", status: "active", currency: "AED", linkedHere: true, linkedElsewhere: false },
      { shopId: 2, name: "Elsewhere", status: "active", currency: "AED", linkedHere: false, linkedElsewhere: true },
      { shopId: 3, name: "JBR", status: "active", currency: "AED", linkedHere: false, linkedElsewhere: false },
    ]);
    api.linkUdoraShop.mockResolvedValue(view([conn({ links: [link(), link({ id: 9, udoraShopId: 3, name: "JBR" })] })]));
    render(<UdoraCard initial={view([conn()])} />);
    await userEvent.click(screen.getByRole("button", { name: /Link another shop/ }));
    const form = await screen.findByTestId("udora-link-form");
    const select = await within(form).findByLabelText("Udora shop");
    await waitFor(() => expect(within(select).getAllByRole("option")).toHaveLength(4));
    const options = within(select).getAllByRole("option") as HTMLOptionElement[];
    expect(options.find((o) => o.value === "1123")?.disabled).toBe(true);
    expect(options.find((o) => o.value === "2")?.disabled).toBe(true);
    expect(options.find((o) => o.value === "3")?.disabled).toBe(false);
    fireEvent.change(select, { target: { value: "3" } });
    fireEvent.change(within(form).getByLabelText("Branch for its orders"), { target: { value: "2" } });
    fireEvent.change(within(form).getByLabelText("Display name (optional)"), { target: { value: "JBR Walk" } });
    await userEvent.click(within(form).getByRole("button", { name: "Link this shop" }));
    await waitFor(() => expect(api.linkUdoraShop).toHaveBeenCalledWith(3, { udoraShopId: 3, outletId: 2, displayName: "JBR Walk" }));
    await waitFor(() => expect(screen.getAllByTestId("udora-link-row")).toHaveLength(2));
  });

  it("a refused token: the banner; Sync, Preview and Link another shop are off; Test connection stays", () => {
    render(<UdoraCard initial={view([conn({ credentialStatus: "rejected" })])} />);
    expect(screen.getByTestId("udora-rejected").textContent).toMatch(/stopped calling Udora/);
    expect(screen.getByTestId("udora-connection-status").textContent).toBe("Token refused");
    expect((screen.getByRole("button", { name: /Sync now/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Preview/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Link another shop/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Test connection" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("the connection shows its real state: last sync across its shops, and its problem line only while it has one", () => {
    const recent = new Date(Date.now() - 2 * 60_000).toISOString();
    const { unmount } = render(<UdoraCard initial={view([conn({ lastSyncAt: recent, lastError: null })])} />);
    expect(screen.getByTestId("udora-connection-activity").textContent).toMatch(/^Last sync .*ago, last webhook none yet$/);
    expect(screen.queryByTestId("udora-connection-error")).toBeNull();
    unmount();
    render(<UdoraCard initial={view([conn({ lastSyncAt: null, lastError: "Could not reach Udora" })])} />);
    expect(screen.getByTestId("udora-connection-activity").textContent).toMatch(/^Last sync not yet/);
    expect(screen.getByTestId("udora-connection-error").textContent).toBe("Could not reach Udora");
  });

  it("unlink and disconnect are confirmed first", async () => {
    api.unlinkUdoraShop.mockResolvedValue(view([conn({ links: [] })]));
    api.disconnectUdora.mockResolvedValue(view([]));
    render(<UdoraCard initial={view([conn()])} />);
    await userEvent.click(screen.getByRole("button", { name: "Unlink" }));
    await answerConfirm(false);
    expect(api.unlinkUdoraShop).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Unlink" }));
    await answerConfirm(true);
    await waitFor(() => expect(api.unlinkUdoraShop).toHaveBeenCalledWith(7));
    await userEvent.click(screen.getByRole("button", { name: /Disconnect/ }));
    await answerConfirm(true);
    await waitFor(() => expect(api.disconnectUdora).toHaveBeenCalledWith(3));
  });
});

describe("UdoraPreviewModal", () => {
  const preview: UdoraPreview = {
    udoraShop: { id: 1123, name: "Rose Garden", visibleToToken: true, currency: "AED" },
    shopCurrency: "AED",
    shopTimezone: "Asia/Dubai",
    days: [{ date: "2026-12-01", listed: 1 }],
    listedTotal: 1,
    timestampUnits: ["seconds"],
    warnings: [],
    callsMade: 9,
    orders: [
      {
        id: 98765,
        status: { code: 2, label: "Accepted" },
        outcome: "would_import",
        wouldBeStatus: "confirmed",
        createdRaw: 1764583200,
        createdUnit: "seconds",
        createdAt: "2026-12-01T10:00:00.000Z",
        deliveryFromRaw: 1764597600,
        deliveryFromUnit: "seconds",
        deliveryFrom: "2026-12-01T14:00:00.000Z",
        deliveryTo: "2026-12-01T16:00:00.000Z",
        deliveryDate: "2026-12-01",
        deliverySlot: "6:00 PM - 8:00 PM",
        deliveryType: "Seller's own delivery",
        timeType: "Within a time interval",
        items: [
          { name: "Eleven red roses", externalItemId: "ROSE", count: 2, cost: "150.50", price: "175.00", discountPercent: 14, currency: "AED", linkedToProduct: false },
        ],
        total: "301.00",
        currency: "AED",
        addressLines: ["Dubai Marina, Tower 3", "apt 1204"],
        postcard: true,
        customerPhone: "•••• 111",
        recipientPhone: null,
        warnings: ["1 item(s) are not linked to a Requital product yet (they would wait in Unmapped items)."],
      },
    ],
  };

  it("shows how the orders would map, with masked phones, and calls nothing but the preview", async () => {
    api.previewUdoraLink.mockResolvedValue(preview);
    render(<UdoraPreviewModal linkId={7} shopName="Rose Garden" onClose={() => {}} />);
    await screen.findByTestId("udora-preview");
    expect(api.previewUdoraLink).toHaveBeenCalledWith(7);
    expect(screen.getByTestId("udora-preview-units").textContent).toBe("seconds");
    expect(screen.getByText("Would be imported")).toBeTruthy();
    expect(screen.getByTestId("udora-preview-phones").textContent).toBe("Customer •••• 111, recipient not sent");
    expect(screen.getByText(/6:00 PM - 8:00 PM/)).toBeTruthy();
    expect(screen.getByText(/Dubai Marina, Tower 3 \| apt 1204/)).toBeTruthy();
    for (const fn of [api.addUdoraConnection, api.linkUdoraShop, api.updateUdoraLink, api.unlinkUdoraShop, api.syncUdoraLink, api.cancelOrder]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it("shows the server's message when Preview cannot run", async () => {
    api.previewUdoraLink.mockRejectedValue(new Error("Wait a minute before running Preview again."));
    render(<UdoraPreviewModal linkId={7} shopName="Rose Garden" onClose={() => {}} />);
    expect(await screen.findByText("Wait a minute before running Preview again.")).toBeTruthy();
  });
});

describe("UdoraOrderPanel", () => {
  it("read-only: 'Managed in Udora', the Udora shop name and id, no photo actions", async () => {
    api.getUdoraOrderPanel.mockResolvedValue(panel());
    render(<UdoraOrderPanel orderId={55} canManage postcard="Happy birthday!" />);
    await screen.findByTestId("udora-order-panel");
    expect(screen.getByTestId("udora-read-only").textContent).toBe("Managed in Udora (read-only)");
    expect(screen.getByTestId("udora-managed-note")).toBeTruthy();
    expect(screen.getByTestId("udora-shop-name").textContent).toBe("Marina (1123)");
    expect(screen.getByText("98765")).toBeTruthy();
    expect(screen.queryByTestId("udora-photo-actions")).toBeNull();
  });

  it("write-back on: no read-only label; photo actions and Retry", async () => {
    api.getUdoraOrderPanel.mockResolvedValue(
      panel({
        managedInUdora: false,
        writeBackEnabled: true,
        hasDriverProofPhoto: true,
        writebacks: [{ kind: "accept", status: "failed", lastError: "Udora answered 500", syncedAt: null, updatedAt: "2026-12-01T10:00:00.000Z" }],
      }),
    );
    api.retryUdoraWriteback.mockResolvedValue({ status: "synced" });
    render(<UdoraOrderPanel orderId={55} canManage />);
    await screen.findByTestId("udora-photo-actions");
    expect(screen.queryByTestId("udora-read-only")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(api.retryUdoraWriteback).toHaveBeenCalledWith(55, "accept"));
  });
});

describe("CancelOrderDialog for a Udora order", () => {
  it("write-back off: cancels in Requital only, no reason asked, nothing sent for Udora", async () => {
    api.getUdoraOrderPanel.mockResolvedValue(panel());
    api.cancelOrder.mockResolvedValue({ id: 55 });
    render(<CancelOrderDialog order={order} onClose={() => {}} onCancelled={() => {}} />);
    await screen.findByTestId("udora-cancel-local");
    expect(screen.queryByTestId("udora-refuse")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Cancel order" }));
    await waitFor(() => expect(api.cancelOrder).toHaveBeenCalledWith(55, {}));
  });

  it("write-back on: a reason is required, Other needs text, and the refusal is sent", async () => {
    api.getUdoraOrderPanel.mockResolvedValue(panel({ writeBackEnabled: true, managedInUdora: false }));
    api.cancelOrder.mockResolvedValue({ id: 55 });
    render(<CancelOrderDialog order={order} onClose={() => {}} onCancelled={() => {}} />);
    await screen.findByTestId("udora-refuse");
    await userEvent.click(screen.getByRole("button", { name: "Cancel order" }));
    expect(await screen.findByText("Choose why you are refusing this order in Udora.")).toBeTruthy();
    expect(api.cancelOrder).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Reason for Udora"), { target: { value: "6" } });
    await userEvent.click(screen.getByRole("button", { name: "Cancel order" }));
    expect(await screen.findByText("Say why in a few words.")).toBeTruthy();
    expect(api.cancelOrder).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText("Reason"), "Shop closed today");
    await userEvent.type(screen.getByLabelText("Message to the customer (optional)"), "Sorry");
    await userEvent.click(screen.getByRole("button", { name: "Cancel order" }));
    await waitFor(() =>
      expect(api.cancelOrder).toHaveBeenCalledWith(55, {
        udoraRefuse: { reason: 6, reasonText: "Shop closed today", commentClient: "Sorry" },
      }),
    );
  });
});
