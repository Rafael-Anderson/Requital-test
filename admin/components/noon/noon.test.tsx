import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { NoonListingItem, NoonStatus, Product } from "@/lib/types";

const api = vi.hoisted(() => ({
  getIntegrationReadiness: vi.fn(),
  getNoonStatus: vi.fn(),
  saveNoonKey: vi.fn(),
  updateNoonSettings: vi.fn(),
  testNoonConnection: vi.fn(),
  mapNoonWarehouse: vi.fn(),
  createNoonWebhookCredentials: vi.fn(),
  disconnectNoon: vi.fn(),
  listNoonProducts: vi.fn(),
  listNoonOrders: vi.fn(),
  getNoonLog: vi.fn(),
  listOutlets: vi.fn(),
  retryNoonOrder: vi.fn(),
  syncNoonPrices: vi.fn(),
  syncNoonStock: vi.fn(),
  noonWebhookUrl: (p: string) => `https://api.requital.io${p}`,
  getNoonListing: vi.fn(),
  saveNoonListing: vi.fn(),
  pushNoonProduct: vi.fn(),
  refreshNoonProduct: vi.fn(),
  searchNoonCategories: vi.fn(),
  getNoonCategoryAttributes: vi.fn(),
  bulkSendToNoon: vi.fn(),
}));
vi.mock("@/lib/api", () => api);
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/Toast", () => ({ useToast: () => toast }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

import NoonIntegrationPage from "@/app/integrations/noon/page";
import NoonProductPanel, { pickNoonList } from "./NoonProductPanel";
import NoonBulkSendButton from "./NoonBulkSendButton";
import { shipByText } from "./NoonOrderPanel";

const status = (over: Partial<NoonStatus> = {}): NoonStatus => ({
  platformEnabled: true,
  featureEnabled: true,
  connected: true,
  enabled: true,
  keyIdLast4: "9f2c",
  projectCode: "PRJ123",
  countries: ["ae"],
  status: "connected",
  statusAt: "2026-12-19T08:00:00.000Z",
  lastError: null,
  throttledUntil: null,
  webhookConfigured: false,
  priceMarkup: { ae: 10 },
  stockBuffer: 2,
  lastPriceSyncAt: null,
  lastStockSyncAt: null,
  lastStockReconcileAt: null,
  lastOrderAt: null,
  warehouses: [{ warehouseCode: "WH1", name: "Dubai", countryCode: "ae", outletId: null, outletName: null }],
  ...over,
});

const product = {
  id: 5,
  name: "Red roses",
  slug: "red-roses",
  sku: "RR-1",
  barcode: "",
  brand: null,
  variants: [],
} as unknown as Product;

beforeEach(() => {
  vi.clearAllMocks();
  api.getIntegrationReadiness.mockRejectedValue(new Error("none"));
  api.listOutlets.mockResolvedValue([{ id: 1, name: "Main" }]);
  api.listNoonProducts.mockResolvedValue([]);
  api.listNoonOrders.mockResolvedValue([]);
  api.getNoonLog.mockResolvedValue([]);
});
afterEach(cleanup);

describe("Integrations > noon page", () => {
  it("shows only a not-available message while the platform switch or the shop feature is off", async () => {
    api.getNoonStatus.mockResolvedValue(status({ platformEnabled: false, featureEnabled: false, connected: false }));
    render(<NoonIntegrationPage />);
    expect(await screen.findByText(/noon isn't available yet\. Contact Requital support\./)).toBeTruthy();
    expect(screen.queryByText("Upload key file")).toBeNull();
    expect(api.listOutlets).not.toHaveBeenCalled();
  });

  it("names the missing piece: platform switch off vs the shop's own flag off", async () => {
    api.getNoonStatus.mockResolvedValue(status({ platformEnabled: true, featureEnabled: false, connected: false }));
    render(<NoonIntegrationPage />);
    expect(await screen.findByText(/noon isn't turned on for your shop\. Contact Requital support\./)).toBeTruthy();
    cleanup();
    api.getIntegrationReadiness.mockResolvedValue([
      { key: "noon", name: "noon", ready: false, missing: ["platform_switch"], message: "noon isn't available yet. Contact Requital support." },
    ]);
    api.getNoonStatus.mockResolvedValue(status({ platformEnabled: false, featureEnabled: true, connected: false }));
    render(<NoonIntegrationPage />);
    expect(await screen.findByText(/noon isn't available yet\. Contact Requital support\./)).toBeTruthy();
    expect(screen.queryByText(/not turned on/)).toBeNull();
  });

  it("shows the key only by its last four characters, the project and the warehouse mapping", async () => {
    api.getNoonStatus.mockResolvedValue(status());
    render(<NoonIntegrationPage />);
    expect(await screen.findByText("9f2c")).toBeTruthy();
    expect(screen.getByText("PRJ123")).toBeTruthy();
    expect(screen.getByLabelText("Outlet for Dubai")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/PRIVATE KEY/);
  });

  it("explains a rejected key", async () => {
    api.getNoonStatus.mockResolvedValue(status({ status: "credentials_rejected" }));
    render(<NoonIntegrationPage />);
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("shows new webhook credentials once, with the full URL", async () => {
    api.getNoonStatus.mockResolvedValue(status());
    api.createNoonWebhookCredentials.mockResolvedValue({ webhookPath: "/noon/webhook/tok123", apiKey: "key-abc" });
    render(<NoonIntegrationPage />);
    fireEvent.click(await screen.findByText("Create webhook credentials"));
    expect(await screen.findByText("https://api.requital.io/noon/webhook/tok123")).toBeTruthy();
    expect(screen.getByText("key-abc")).toBeTruthy();
  });

  it("saves markup and buffer as numbers", async () => {
    api.getNoonStatus.mockResolvedValue(status());
    api.updateNoonSettings.mockResolvedValue(status());
    render(<NoonIntegrationPage />);
    fireEvent.change(await screen.findByLabelText("Markup UAE (%)"), { target: { value: "15" } });
    fireEvent.change(screen.getByLabelText("Safety buffer (units)"), { target: { value: "3" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() =>
      expect(api.updateNoonSettings).toHaveBeenCalledWith({ priceMarkup: { ae: 15, sa: 0 }, stockBuffer: 3 }),
    );
  });
});

describe("Sell on noon panel", () => {
  it("renders nothing when noon is not connected", async () => {
    api.getNoonStatus.mockResolvedValue(status({ connected: false }));
    const { container } = render(<NoonProductPanel product={product} />);
    await waitFor(() => expect(api.getNoonStatus).toHaveBeenCalled());
    expect(container.textContent).toBe("");
    expect(api.getNoonListing).not.toHaveBeenCalled();
  });

  it("renders nothing when the api module has no noon helpers (old mocks)", async () => {
    api.getNoonStatus.mockImplementation(() => {
      throw new TypeError("not a function");
    });
    const { container } = render(<NoonProductPanel product={product} />);
    await waitFor(() => expect(api.getNoonStatus).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("saves the listing with the product SKU as the default partner SKU", async () => {
    api.getNoonStatus.mockResolvedValue(status());
    api.getNoonListing.mockResolvedValue([]);
    const saved: NoonListingItem[] = [];
    api.saveNoonListing.mockResolvedValue(saved);
    render(<NoonProductPanel product={product} />);
    fireEvent.click(await screen.findByRole("switch", { name: "Sell on noon" }));
    fireEvent.click(screen.getByText("Save noon details"));
    await waitFor(() =>
      expect(api.saveNoonListing).toHaveBeenCalledWith(5, {
        enabled: true,
        categoryCode: null,
        brand: null,
        attributes: {},
        items: [{ variantId: null, partnerSku: "RR-1", barcode: null }],
      }),
    );
  });
});

describe("helpers", () => {
  it("reads a category list from whatever wrapper noon uses", () => {
    expect(pickNoonList({ data: { categories: [{ code: "flowers", name: "Flowers" }, { nope: 1 }] } })).toEqual([
      { code: "flowers", name: "Flowers", required: false },
    ]);
    expect(pickNoonList(null)).toEqual([]);
    expect(pickNoonList({ items: [{ attribute_code: "color", title: "Colour", is_mandatory: true }] })).toEqual([
      { code: "color", name: "Colour", required: true },
    ]);
  });

  it("counts down to the ship-by time", () => {
    const now = Date.parse("2026-12-19T10:00:00Z");
    expect(shipByText("2026-12-21T13:00:00Z", now)).toEqual({ text: "2 days 3 h left", overdue: false, soon: false });
    expect(shipByText("2026-12-19T13:00:00Z", now)).toEqual({ text: "3 h left", overdue: false, soon: true });
    expect(shipByText("2026-12-19T08:00:00Z", now)?.overdue).toBe(true);
    expect(shipByText(null, now)).toBeNull();
  });

  it("bulk send button stays hidden while noon is off", async () => {
    api.getNoonStatus.mockResolvedValue(status({ featureEnabled: false }));
    const { container } = render(<NoonBulkSendButton productIds={[1]} />);
    await waitFor(() => expect(api.getNoonStatus).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
