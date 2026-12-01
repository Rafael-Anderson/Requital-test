import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UdoraOrderPanel as Panel, UdoraView } from "@/lib/types";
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
    connectUdora: vi.fn(),
    disconnectUdora: vi.fn(),
    listOutlets: vi.fn(),
    listUdoraShops: vi.fn(),
    pickUdoraShop: vi.fn(),
    setUdoraWriteBack: vi.fn(),
    syncUdora: vi.fn(),
    testUdora: vi.fn(),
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
import CancelOrderDialog, { type CancellableOrder } from "@/components/orders/CancelOrderDialog";

const TOKEN_PATH = "/udora/webhook/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd";

const view = (over: Partial<UdoraView> = {}): UdoraView => ({
  available: true,
  status: "connected",
  udoraShop: { id: 1123, name: "Rose Garden", currency: "AED" },
  outletId: 1,
  writeBackEnabled: false,
  credentialStatus: null,
  credentialStatusAt: null,
  hasWebhookSecret: false,
  webhookPath: TOKEN_PATH,
  lastSyncAt: null,
  lastWebhookAt: null,
  lastError: null,
  ...over,
});

const panel = (over: Partial<Panel> = {}): Panel => ({
  udoraOrderId: 98765,
  udoraShopId: 1123,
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
  api.listOutlets.mockResolvedValue([]);
});
afterEach(cleanup);

describe("UdoraCard", () => {
  it("disconnected: token and secret fields with the paste hint, Connect, no webhook box, no write-back switch", () => {
    render(<UdoraCard initial={view({ status: "disconnected", udoraShop: null, webhookPath: null })} />);
    expect(screen.getByTestId("udora-status").textContent).toBe("Not connected");
    expect(screen.getByLabelText("API token").getAttribute("type")).toBe("password");
    expect(screen.getByLabelText("Webhook signing secret (optional)")).toBeTruthy();
    expect(screen.getAllByPlaceholderText("Paste from your Udora seller account.").length).toBe(2);
    expect(screen.getByRole("button", { name: /Connect/ })).toBeTruthy();
    expect(screen.queryByText(/Copy to your Udora seller dashboard/)).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("connect sends the token once, clears the fields and shows the server's field errors", async () => {
    api.connectUdora.mockRejectedValueOnce(
      new api.ApiError("API token looks like a web address.", 400, undefined, { apiToken: "API token looks like a web address." }),
    );
    render(<UdoraCard initial={view({ status: "disconnected", udoraShop: null, webhookPath: null })} />);
    await userEvent.type(screen.getByLabelText("API token"), "https://apis.udora.com");
    await userEvent.click(screen.getByRole("button", { name: /Connect/ }));
    await waitFor(() => expect(screen.getAllByText("API token looks like a web address.").length).toBeGreaterThan(0));

    api.connectUdora.mockResolvedValueOnce({ view: view(), shops: [] });
    fireEvent.change(screen.getByLabelText("API token"), { target: { value: "eyJhbGciOiJIUzI1NiJ9.payload.sig" } });
    await userEvent.click(screen.getByRole("button", { name: /Connect/ }));
    await waitFor(() => expect(screen.getByTestId("udora-status").textContent).toBe("Connected"));
    expect(api.connectUdora).toHaveBeenLastCalledWith({ apiToken: "eyJhbGciOiJIUzI1NiJ9.payload.sig" });
    expect(screen.queryByLabelText("API token")).toBeNull();
  });

  it("needs_shop: lists the Udora shops and saves the one picked", async () => {
    api.listUdoraShops.mockResolvedValue([
      { shopId: 1, name: "North", status: "active", currency: "AED" },
      { shopId: 2, name: "South", status: "active", currency: null },
    ]);
    api.pickUdoraShop.mockResolvedValue(view({ udoraShop: { id: 2, name: "South", currency: null } }));
    render(<UdoraCard initial={view({ status: "needs_shop", udoraShop: null, webhookPath: null })} />);
    const select = await screen.findByLabelText("Udora shop");
    await waitFor(() => expect(screen.getByText("South")).toBeTruthy());
    fireEvent.change(select, { target: { value: "2" } });
    await userEvent.click(screen.getByRole("button", { name: "Use this shop" }));
    await waitFor(() => expect(api.pickUdoraShop).toHaveBeenCalledWith(2));
    expect(screen.getByTestId("udora-status").textContent).toBe("Connected");
  });

  it("connected: shows the webhook URL to copy, write-back OFF with its explanation, and the rejected banner", () => {
    render(<UdoraCard initial={view({ credentialStatus: "rejected", credentialStatusAt: "2026-12-01T10:00:00.000Z" })} />);
    expect(screen.getByText(`https://api.requital.io${TOKEN_PATH}`)).toBeTruthy();
    expect(screen.getByTestId("udora-rejected")).toBeTruthy();
    const sw = screen.getByRole("switch", { name: "Write-back to Udora" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/Requital only reads Udora orders and never changes anything in Udora/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Sync now/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Disconnect/ })).toBeTruthy();
    expect(screen.queryByLabelText("API token")).toBeNull();
  });

  it("turning write-back on asks first; declining changes nothing", async () => {
    render(<UdoraCard initial={view()} />);
    await userEvent.click(screen.getByRole("switch", { name: "Write-back to Udora" }));
    expect(await answerConfirm(false)).toMatch(/refuse it in Udora/);
    expect(api.setUdoraWriteBack).not.toHaveBeenCalled();

    api.setUdoraWriteBack.mockResolvedValue(view({ writeBackEnabled: true }));
    await userEvent.click(screen.getByRole("switch", { name: "Write-back to Udora" }));
    await answerConfirm(true);
    await waitFor(() => expect(api.setUdoraWriteBack).toHaveBeenCalledWith(true));
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Write-back to Udora" }).getAttribute("aria-checked")).toBe("true"),
    );
  });

  it("disconnect is confirmed first", async () => {
    api.disconnectUdora.mockResolvedValue(view({ status: "disconnected", udoraShop: null, webhookPath: null }));
    render(<UdoraCard initial={view()} />);
    await userEvent.click(screen.getByRole("button", { name: /Disconnect/ }));
    await answerConfirm(true);
    await waitFor(() => expect(api.disconnectUdora).toHaveBeenCalled());
    expect(screen.getByTestId("udora-status").textContent).toBe("Not connected");
  });
});

describe("UdoraOrderPanel", () => {
  it("read-only while write-back is off: no photo actions, a read-only note", async () => {
    api.getUdoraOrderPanel.mockResolvedValue(panel());
    render(<UdoraOrderPanel orderId={55} canManage postcard="Happy birthday!" />);
    await screen.findByTestId("udora-order-panel");
    expect(screen.getByText("98765")).toBeTruthy();
    expect(screen.getByTestId("udora-status-label").textContent).toBe("New");
    expect(screen.getByText("Omar")).toBeTruthy();
    expect(screen.getByText("Happy birthday!")).toBeTruthy();
    expect(screen.getByText("Call at the gate")).toBeTruthy();
    expect(screen.getByTestId("udora-read-only")).toBeTruthy();
    expect(screen.queryByTestId("udora-photo-actions")).toBeNull();
  });

  it("write-back on: photo actions, the driver photo option, and Retry on a failed write-back", async () => {
    api.getUdoraOrderPanel.mockResolvedValue(
      panel({
        writeBackEnabled: true,
        hasDriverProofPhoto: true,
        writebacks: [{ kind: "accept", status: "failed", lastError: "Udora answered 500", syncedAt: null, updatedAt: "2026-12-01T10:00:00.000Z" }],
      }),
    );
    api.retryUdoraWriteback.mockResolvedValue({ status: "synced" });
    api.uploadUdoraPhoto.mockResolvedValue({ queued: true });
    render(<UdoraOrderPanel orderId={55} canManage />);
    await screen.findByTestId("udora-photo-actions");
    expect(screen.queryByTestId("udora-read-only")).toBeNull();
    expect(screen.getByText("Accept: not synced to Udora")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(api.retryUdoraWriteback).toHaveBeenCalledWith(55, "accept"));
    await userEvent.click(await screen.findByRole("button", { name: /Use the driver/ }));
    await waitFor(() => expect(api.uploadUdoraPhoto).toHaveBeenCalledWith(55, "after", null, true));
  });

  it("staff who cannot manage see no actions", async () => {
    api.getUdoraOrderPanel.mockResolvedValue(
      panel({
        writeBackEnabled: true,
        writebacks: [{ kind: "finish", status: "failed", lastError: null, syncedAt: null, updatedAt: "2026-12-01T10:00:00.000Z" }],
      }),
    );
    render(<UdoraOrderPanel orderId={55} canManage={false} />);
    await screen.findByTestId("udora-order-panel");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.queryByTestId("udora-photo-actions")).toBeNull();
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
    api.getUdoraOrderPanel.mockResolvedValue(panel({ writeBackEnabled: true }));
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
