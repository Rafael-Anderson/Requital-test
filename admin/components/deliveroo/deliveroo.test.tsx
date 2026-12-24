import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const api = vi.hoisted(() => ({
  API_URL: "http://api.test",
  deliverooWebhookUrl: (p: string) => `http://api.test${p}`,
  getDeliverooOverview: vi.fn(),
  listOutlets: vi.fn(),
  createChannelConnection: vi.fn(),
  requestChannelVerification: vi.fn(),
  setChannelConnectionEnabled: vi.fn(),
  syncDeliverooConnection: vi.fn(),
  getDeliverooOrderInfo: vi.fn(),
  updateDeliverooItems: vi.fn(),
  setDeliverooItemPicked: vi.fn(),
  askDeliverooMoreTime: vi.fn(),
  listDeliverooSubstitutions: vi.fn(),
  substituteDeliverooItem: vi.fn(),
  getIntegrationReadiness: vi.fn(),
  getDeliverooSiteBrand: vi.fn(),
  resolveImageUrl: (p: string) => `http://api.test${p}`,
  uploadDeliverooCover: vi.fn(),
  resetDeliverooCover: vi.fn(),
}));
vi.mock("@/lib/api", () => api);
const toast = vi.fn();
vi.mock("@/components/ui/Toast", () => ({ useToast: () => toast }));
const confirmDialog = vi.hoisted(() => vi.fn().mockResolvedValue(true));
vi.mock("@/lib/dialogs", () => ({ confirmDialog }));

import DeliverooIntegrationPage from "@/app/integrations/deliveroo/page";
// The camera itself is a phone's; what a code does is ours.
const camera = vi.hoisted(() => ({ scan: null as unknown as (code: string) => Promise<unknown> }));
vi.mock("@/components/BarcodeCamera", () => ({
  default: ({ onCode }: { onCode: typeof camera.scan }) => {
    // eslint-disable-next-line react-hooks/immutability -- a test's own hook into the component
    camera.scan = (code) => act(async () => onCode(code));
    return null;
  },
}));
import { riderLabel } from "@/lib/deliveroo";
import DeliverooOrderPanel from "./DeliverooOrderPanel";

const overview = {
  available: true,
  environment: "sandbox",
  liveEnvironment: "sandbox",
  platform: { hasCredentials: true, hasWebhookSecret: false },
  webhookPaths: {
    picking: "/channels/deliveroo/sandbox/picking",
    orders: "/channels/deliveroo/sandbox/orders",
    riders: "/channels/deliveroo/sandbox/riders",
    menu: "/channels/deliveroo/sandbox/menu",
    catalogue: "/channels/deliveroo/sandbox/catalogue",
  },
  cover: { path: "/channels/deliveroo/images/covers/1-abc.jpg", isDefault: true },
  connections: [
    {
      id: 7,
      outletId: 1,
      outletName: "Main Branch",
      locationId: "101",
      brandId: "brand-1",
      siteId: null,
      apiSuite: "retail",
      enabled: true,
      verified: true,
      lastSyncAt: null,
      lastError: null,
      catalogue: {
        itemCount: 12,
        lastUploadStatus: "success",
        lastUploadAt: "2026-12-20T10:00:00Z",
        lastListingsAt: null,
        lastAvailabilityAt: null,
        lastError: null,
        lastErrorAt: null,
        problems: [] as { productId: number | null; name: string | null; message: string }[],
        skipped: { total: 0, items: [] as { productId: number | null; name: string; reason: string }[] },
      },
    },
  ],
  deliveries: [
    { source: "riders", eventType: "rider.status_update", status: "processed", receivedAt: "2026-12-20T10:00:00Z", processedAt: null, orderRef: null },
  ],
};

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  api.listOutlets.mockResolvedValue([{ id: 1, name: "Main Branch" }]);
  api.getIntegrationReadiness.mockRejectedValue(new Error("none"));
});

describe("Integrations > Deliveroo", () => {
  it("shows the environment, the webhook address for every event type and the catalogue state", async () => {
    api.getDeliverooOverview.mockResolvedValue(overview);
    render(<DeliverooIntegrationPage />);
    expect(await screen.findByTestId("deliveroo-env")).toHaveTextContent("Sandbox (test orders only)");
    for (const k of ["picking", "orders", "riders", "menu", "catalogue"]) {
      expect(screen.getByTitle(`http://api.test/channels/deliveroo/sandbox/${k}`)).toBeInTheDocument();
    }
    expect(screen.getByText("Accepted by Deliveroo (12 items)")).toBeInTheDocument();
    expect(screen.getByText("rider.status_update")).toBeInTheDocument();
  });

  it("Sync to Deliveroo now calls the sync route and reports Deliveroo's problem", async () => {
    api.getDeliverooOverview.mockResolvedValue(overview);
    api.syncDeliverooConnection.mockResolvedValue({ uploaded: false, availability: false, message: "Set the Deliveroo brand id first" });
    render(<DeliverooIntegrationPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Sync to Deliveroo now/ }));
    await waitFor(() => expect(api.syncDeliverooConnection).toHaveBeenCalledWith(7));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Set the Deliveroo brand id first", "error"));
  });

  it("shows what Deliveroo refused and what was left out, by product name", async () => {
    const [site] = overview.connections;
    api.getDeliverooOverview.mockResolvedValue({
      ...overview,
      connections: [
        {
          ...site,
          catalogue: {
            ...site.catalogue,
            lastUploadStatus: "external_error",
            lastError: "Deliveroo did not accept the catalogue. See what to fix below.",
            problems: [{ productId: 4, name: "Red roses", message: "The tax rate is missing." }],
            skipped: { total: 3, items: [{ productId: 5, name: "Tall vase", reason: "Its tax rate is 15%." }] },
          },
        },
      ],
    });
    render(<DeliverooIntegrationPage />);
    expect(await screen.findByRole("link", { name: "Red roses" })).toHaveAttribute("href", "/products/4/edit");
    expect(screen.getByText("The tax rate is missing.")).toBeInTheDocument();
    expect(screen.getByText("Left out of Deliveroo (3)")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Tall vase" })).toBeInTheDocument();
    expect(screen.getByText("And 2 more.")).toBeInTheDocument();
  });

  it("uploads a cover image, shows the server's reason when it is too small, and goes back to the default", async () => {
    api.getDeliverooOverview.mockResolvedValue(overview);
    api.uploadDeliverooCover.mockRejectedValueOnce(new Error("The cover image must be at least 1920 x 1080 pixels."));
    render(<DeliverooIntegrationPage />);
    const input = await screen.findByLabelText("Deliveroo cover image file");
    expect(screen.queryByRole("button", { name: "Use the default" })).toBeNull();
    const file = new File(["x"], "c.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(toast).toHaveBeenCalledWith("The cover image must be at least 1920 x 1080 pixels.", "error"));
    api.uploadDeliverooCover.mockResolvedValue({ path: "/uploads/channels/1/a.jpg", isDefault: false });
    api.getDeliverooOverview.mockResolvedValue({ ...overview, cover: { path: "/uploads/channels/1/a.jpg", isDefault: false } });
    fireEvent.change(input, { target: { files: [file] } });
    const reset = await screen.findByRole("button", { name: "Use the default" });
    expect(screen.getByAltText("Your Deliveroo cover image")).toHaveAttribute("src", "http://api.test/uploads/channels/1/a.jpg");
    api.resetDeliverooCover.mockResolvedValue({ path: "/x.jpg", isDefault: true });
    fireEvent.click(reset);
    await waitFor(() => expect(api.resetDeliverooCover).toHaveBeenCalled());
  });

  it("adds a Retail location for an outlet", async () => {
    api.getDeliverooOverview.mockResolvedValue({ ...overview, connections: [] });
    api.createChannelConnection.mockResolvedValue({ id: 9 });
    render(<DeliverooIntegrationPage />);
    await screen.findByText("No Deliveroo locations yet.");
    await screen.findByRole("option", { name: "Main Branch" });
    fireEvent.change(screen.getByLabelText("Outlet"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Deliveroo location id"), { target: { value: "101" } });
    fireEvent.change(screen.getByLabelText("Deliveroo brand id (optional)"), { target: { value: "brand-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add location" }));
    await waitFor(() =>
      expect(api.createChannelConnection).toHaveBeenCalledWith({
        outletId: 1,
        provider: "deliveroo",
        apiSuite: "retail",
        externalLocationId: "101",
        externalBrandId: "brand-1",
      }),
    );
  });

  it("fetches the brand id from Deliveroo when it is left empty, then adds the location", async () => {
    api.getDeliverooOverview.mockResolvedValue({ ...overview, connections: [] });
    api.getDeliverooSiteBrand.mockResolvedValue({ siteId: "101", brandId: "brand-auto", environment: "sandbox" });
    api.createChannelConnection.mockResolvedValue({ id: 9 });
    render(<DeliverooIntegrationPage />);
    await screen.findByRole("option", { name: "Main Branch" });
    // One outlet: preselected, no click needed.
    await waitFor(() => expect(screen.getByLabelText("Outlet")).toHaveValue("1"));
    fireEvent.change(screen.getByLabelText("Deliveroo location id"), { target: { value: "101" } });
    fireEvent.click(screen.getByRole("button", { name: "Add location" }));
    await waitFor(() =>
      expect(api.createChannelConnection).toHaveBeenCalledWith({
        outletId: 1,
        provider: "deliveroo",
        apiSuite: "retail",
        externalLocationId: "101",
        externalBrandId: "brand-auto",
      }),
    );
    expect(api.getDeliverooSiteBrand).toHaveBeenCalledWith("101");
  });

  it("Get brand ID fills the field; a site Deliveroo does not know shows a clear error and adds nothing", async () => {
    api.getDeliverooOverview.mockResolvedValue({ ...overview, connections: [] });
    api.getDeliverooSiteBrand.mockResolvedValueOnce({ siteId: "101", brandId: "brand-x", environment: "sandbox" });
    render(<DeliverooIntegrationPage />);
    await screen.findByRole("option", { name: "Main Branch" });
    fireEvent.change(screen.getByLabelText("Deliveroo location id"), { target: { value: "101" } });
    fireEvent.click(screen.getByRole("button", { name: "Get brand ID" }));
    await waitFor(() => expect(screen.getByLabelText("Deliveroo brand id (optional)")).toHaveValue("brand-x"));

    fireEvent.change(screen.getByLabelText("Deliveroo brand id (optional)"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Deliveroo location id"), { target: { value: "999" } });
    api.getDeliverooSiteBrand.mockRejectedValueOnce(
      new Error("Deliveroo could not find a site with id 999. Check the location id in the Deliveroo Developer Portal."),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add location" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Deliveroo could not find a site with id 999.");
    expect(api.createChannelConnection).not.toHaveBeenCalled();
  });

  it("an outlet chosen without a React change event (keyboard, autofill or a script) still counts", async () => {
    api.getDeliverooOverview.mockResolvedValue({ ...overview, connections: [] });
    api.listOutlets.mockResolvedValue([
      { id: 1, name: "Main Branch" },
      { id: 2, name: "Marina" },
    ]);
    api.createChannelConnection.mockResolvedValue({ id: 9 });
    render(<DeliverooIntegrationPage />);
    await screen.findByRole("option", { name: "Marina" });
    const select = screen.getByLabelText("Outlet") as HTMLSelectElement;
    expect(select).toHaveValue("");
    select.value = "2"; // no change event
    // Other fields re-render the form afterwards; the choice must survive.
    fireEvent.change(screen.getByLabelText("Deliveroo location id"), { target: { value: "101" } });
    fireEvent.change(screen.getByLabelText("Deliveroo brand id (optional)"), { target: { value: "brand-1" } });
    expect(select).toHaveValue("2");
    fireEvent.submit(select.form!);
    await waitFor(() =>
      expect(api.createChannelConnection).toHaveBeenCalledWith(expect.objectContaining({ outletId: 2 })),
    );
  });

  it("says so calmly when Deliveroo is not available for the shop", async () => {
    api.getDeliverooOverview.mockResolvedValue({ available: false });
    render(<DeliverooIntegrationPage />);
    expect(await screen.findByText(/Deliveroo isn't turned on for your shop\. Contact Requital support\./)).toBeInTheDocument();
  });

  it("says which Deliveroo piece is missing when Requital has not finished setting it up", async () => {
    api.getDeliverooOverview.mockResolvedValue({ ...overview, environment: null, platform: null, webhookPaths: null });
    api.getIntegrationReadiness.mockResolvedValue([
      { key: "deliveroo", name: "Deliveroo", ready: false, missing: ["environment"], message: "Deliveroo isn't live for your shop yet. Contact Requital support." },
    ]);
    render(<DeliverooIntegrationPage />);
    expect(await screen.findByTestId("deliveroo-missing")).toHaveTextContent("Deliveroo isn't live for your shop yet. Contact Requital support.");
  });

  it("offers Try again when the overview fails", async () => {
    api.getDeliverooOverview.mockRejectedValue(new Error("boom"));
    render(<DeliverooIntegrationPage />);
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("DeliverooOrderPanel", () => {
  const info = {
    externalOrderId: "ord-1",
    displayId: "D1",
    status: "placed",
    environment: "sandbox",
    remakeParentId: null,
    startPickingAt: "2026-12-20T10:00:00Z",
    startPickingError: null,
    startPickingRetrying: false,
    rider: { status: "rider_in_transit", firstName: "Omar", updatedAt: null },
    riderEta: null as string | null,
    riderCollectedAt: null as string | null,
    justInTime: false,
    prepareFor: null as string | null,
    moreTimeMinutes: null as number | null,
    canAskMoreTime: false,
    items: [{ id: "it-1", name: "Roses", quantity: 3, picked: false }],
    itemsPending: false,
    itemsError: null as string | null,
    canAmend: true,
  };

  it("shows the Deliveroo order, status and rider, and changes a quantity in one go", async () => {
    api.getDeliverooOrderInfo.mockResolvedValue(info);
    api.updateDeliverooItems.mockResolvedValue({ ok: true });
    render(<DeliverooOrderPanel orderId={5} canManage />);
    expect(await screen.findByText("On the way (Omar)")).toBeInTheDocument();
    expect(screen.getByText("Placed, waiting for you")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change quantity" }));
    fireEvent.change(screen.getByLabelText("How many Roses can you send?"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.updateDeliverooItems).toHaveBeenCalledWith(5, [{ itemId: "it-1", finalQuantity: 1 }]));
  });

  it("removes an item with a quantity of one", async () => {
    api.getDeliverooOrderInfo.mockResolvedValue({ ...info, items: [{ ...info.items[0], quantity: 1 }] });
    api.updateDeliverooItems.mockResolvedValue({ ok: true });
    render(<DeliverooOrderPanel orderId={5} canManage />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.updateDeliverooItems).toHaveBeenCalledWith(5, [{ itemId: "it-1", finalQuantity: 0 }]));
  });

  it("marks an item as picked and not picked, and shows Deliveroo's reason when it refuses", async () => {
    api.getDeliverooOrderInfo.mockResolvedValueOnce(info).mockResolvedValue({ ...info, items: [{ ...info.items[0], picked: true }] });
    api.setDeliverooItemPicked.mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new Error("The order is already accepted"));
    render(<DeliverooOrderPanel orderId={5} canManage />);
    fireEvent.click(await screen.findByLabelText("3 x Roses"));
    await waitFor(() => expect(api.setDeliverooItemPicked).toHaveBeenCalledWith(5, "it-1", true));
    await waitFor(() => expect(screen.getByLabelText("3 x Roses")).toBeChecked());
    fireEvent.click(screen.getByLabelText("3 x Roses"));
    await waitFor(() => expect(api.setDeliverooItemPicked).toHaveBeenLastCalledWith(5, "it-1", false));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("The order is already accepted", "error"));
  });

  it("picks with the camera: every piece is scanned, and a wrong product is refused", async () => {
    const items = [{ ...info.items[0], quantity: 2, codes: ["0628110001"] }, { id: "it-2", name: "Vase", quantity: 1, picked: true, codes: ["V-1"] }];
    api.getDeliverooOrderInfo.mockResolvedValue({ ...info, items });
    api.setDeliverooItemPicked.mockResolvedValue({ ok: true });
    render(<DeliverooOrderPanel orderId={5} canManage />);
    await screen.findByLabelText("2 x Roses");
    expect(await camera.scan("999")).toEqual({ good: false, text: "999 is not in this order" });
    expect(await camera.scan("V-1")).toEqual({ good: false, text: "Vase is picked already" });
    // The scanner drops the leading zero.
    expect(await camera.scan("628110001")).toEqual({ good: true, text: "Roses: 1 of 2" });
    expect(api.setDeliverooItemPicked).not.toHaveBeenCalled();
    expect(await camera.scan("0628110001")).toEqual({ good: true, text: "Roses: picked" });
    expect(api.setDeliverooItemPicked).toHaveBeenCalledExactlyOnceWith(5, "it-1", true);
  });

  it("searches for a replacement with a word and a quantity, then replaces", async () => {
    api.getDeliverooOrderInfo.mockResolvedValue(info);
    api.listDeliverooSubstitutions.mockResolvedValue([{ substitutionId: "s-1", name: "Large Oranges 4 per pack", priceMinor: 3 }]);
    api.substituteDeliverooItem.mockResolvedValue({ ok: true });
    render(<DeliverooOrderPanel orderId={5} canManage />);
    fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
    expect(api.listDeliverooSubstitutions).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Search word"), { target: { value: " Orange " } });
    fireEvent.change(screen.getByLabelText("How many"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const list = await screen.findByLabelText("Replace with");
    expect(api.listDeliverooSubstitutions).toHaveBeenCalledWith(5, "it-1", 2, "Orange");
    const box = within(screen.getByRole("form", { name: "Replace Roses" }));
    expect(list).toHaveValue("s-1");
    // Asked first, because it can be done only once. A no sends nothing.
    confirmDialog.mockResolvedValueOnce(false);
    fireEvent.click(box.getByRole("button", { name: "Replace" }));
    await waitFor(() => expect(confirmDialog).toHaveBeenCalledTimes(1));
    expect(confirmDialog.mock.calls[0][0].message).toBe(
      "Replace 3 x Roses with 2 x Large Oranges 4 per pack? Deliveroo tells the customer, and it can be changed only once.",
    );
    expect(api.substituteDeliverooItem).not.toHaveBeenCalled();
    confirmDialog.mockResolvedValueOnce(true);
    fireEvent.click(box.getByRole("button", { name: "Replace" }));
    await waitFor(() => expect(api.substituteDeliverooItem).toHaveBeenCalledWith(5, "it-1", "s-1", 2));
    await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
  });

  it("keeps Deliveroo's refusal and an empty result on screen in the Replace box", async () => {
    api.getDeliverooOrderInfo.mockResolvedValue(info);
    api.listDeliverooSubstitutions
      .mockRejectedValueOnce(new Error("Type a word to search for (400, bad_request)"))
      .mockResolvedValueOnce([]);
    render(<DeliverooOrderPanel orderId={5} canManage />);
    fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Type a word to search for");
    fireEvent.change(screen.getByLabelText("Search word"), { target: { value: "zzzz" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText(/found no replacement/)).toBeInTheDocument();
  });

  it("asks for more time only when Deliveroo allows it", async () => {
    api.getDeliverooOrderInfo.mockResolvedValueOnce({ ...info, justInTime: true, canAskMoreTime: true }).mockResolvedValue({ ...info, justInTime: true, moreTimeMinutes: 8 });
    api.askDeliverooMoreTime.mockResolvedValue({ ok: true });
    render(<DeliverooOrderPanel orderId={5} canManage />);
    expect(within(await screen.findByLabelText("Need more time?")).getAllByRole("option")).toHaveLength(10);
    fireEvent.change(await screen.findByLabelText("Need more time?"), { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask Deliveroo" }));
    await waitFor(() => expect(api.askDeliverooMoreTime).toHaveBeenCalledWith(5, 8));
    expect(await screen.findByText("8 minutes given by Deliveroo")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ask Deliveroo" })).toBeNull();
  });

  it("says that Deliveroo accepts an order the rider already collected", async () => {
    api.getDeliverooOrderInfo.mockResolvedValue({ ...info, canAmend: false, justInTime: true, riderCollectedAt: "2026-12-20T10:20:00Z" });
    render(<DeliverooOrderPanel orderId={5} canManage />);
    expect(await screen.findByText(/It can no longer be changed\. Deliveroo accepts it by itself\./)).toBeInTheDocument();
  });

  it("says when Requital is still retrying start picking", async () => {
    api.getDeliverooOrderInfo.mockResolvedValue({ ...info, startPickingError: "Deliveroo answered 503", startPickingRetrying: true });
    render(<DeliverooOrderPanel orderId={5} canManage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Deliveroo answered 503. Requital is trying again. Accept or reject the order within 10 minutes.");
  });

  it("reloads the order once its items changed, not while the change is still to be applied", async () => {
    const changed = { ...info, items: [{ ...info.items[0], id: "it-2", quantity: 1 }] };
    api.getDeliverooOrderInfo
      .mockResolvedValueOnce(info)
      .mockResolvedValueOnce({ ...changed, itemsPending: true, itemsError: "Lilies was added at Deliveroo and is not linked to a product yet." })
      .mockResolvedValue(changed);
    api.updateDeliverooItems.mockResolvedValue({ ok: true });
    api.setDeliverooItemPicked.mockResolvedValue({ ok: true });
    const onItemsChanged = vi.fn();
    render(<DeliverooOrderPanel orderId={5} canManage onItemsChanged={onItemsChanged} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change quantity" }));
    fireEvent.change(screen.getByLabelText("How many Roses can you send?"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The items on this order are not the ones Deliveroo has. Lilies was added at Deliveroo and is not linked to a product yet.");
    expect(onItemsChanged).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("1 x Roses"));
    await waitFor(() => expect(onItemsChanged).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("hides item changes from staff who cannot manage orders and renders nothing for a non-Deliveroo order", async () => {
    api.getDeliverooOrderInfo.mockResolvedValue(info);
    render(<DeliverooOrderPanel orderId={5} canManage={false} />);
    await screen.findByText("On the way (Omar)");
    expect(screen.queryByRole("button", { name: "Change quantity" })).toBeNull();
    cleanup();
    api.getDeliverooOrderInfo.mockRejectedValue(new Error("Not Found"));
    const { container } = render(<DeliverooOrderPanel orderId={6} canManage />);
    await waitFor(() => expect(api.getDeliverooOrderInfo).toHaveBeenCalledWith(6));
    expect(container.textContent).toBe("");
  });

  it("labels rider statuses in plain words", () => {
    expect(riderLabel("rider_assigned")).toBe("Rider assigned");
    expect(riderLabel("SOMETHING_NEW")).toBe("something new");
  });
});
