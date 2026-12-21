import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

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
  listDeliverooSubstitutions: vi.fn(),
  substituteDeliverooItem: vi.fn(),
  getIntegrationReadiness: vi.fn(),
  getDeliverooSiteBrand: vi.fn(),
}));
vi.mock("@/lib/api", () => api);
const toast = vi.fn();
vi.mock("@/components/ui/Toast", () => ({ useToast: () => toast }));
vi.mock("@/lib/dialogs", () => ({ confirmDialog: vi.fn().mockResolvedValue(true) }));

import DeliverooIntegrationPage from "@/app/integrations/deliveroo/page";
import DeliverooOrderPanel, { riderLabel } from "./DeliverooOrderPanel";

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
    rider: { status: "rider_in_transit", firstName: "Omar", updatedAt: null },
    items: [{ id: "it-1", name: "Roses", quantity: 3 }],
    canAmend: true,
  };

  it("shows the Deliveroo order, status and rider, and removes one item", async () => {
    api.getDeliverooOrderInfo.mockResolvedValue(info);
    api.updateDeliverooItems.mockResolvedValue({ ok: true });
    render(<DeliverooOrderPanel orderId={5} canManage />);
    expect(await screen.findByText("On the way (Omar)")).toBeInTheDocument();
    expect(screen.getByText("Placed, waiting for you")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove one" }));
    await waitFor(() => expect(api.updateDeliverooItems).toHaveBeenCalledWith(5, [{ itemId: "it-1", finalQuantity: 2 }]));
  });

  it("hides item changes from staff who cannot manage orders and renders nothing for a non-Deliveroo order", async () => {
    api.getDeliverooOrderInfo.mockResolvedValue(info);
    render(<DeliverooOrderPanel orderId={5} canManage={false} />);
    await screen.findByText("On the way (Omar)");
    expect(screen.queryByRole("button", { name: "Remove one" })).toBeNull();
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
