import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";
import GetReadyDeliveryPage from "./page";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn() }), usePathname: () => "/get-ready/delivery" }));
vi.mock("@/lib/api", () => ({
  listOutlets: vi.fn(),
  getRegions: vi.fn(),
  getShop: vi.fn(),
  listDeliveryZones: vi.fn(),
  createDeliveryZone: vi.fn(),
  updateDeliveryZone: vi.fn(),
  deleteDeliveryZone: vi.fn(),
  updateOutlet: vi.fn(),
  updateShop: vi.fn(),
}));
import * as api from "@/lib/api";

const region = (id: number, nameEn: string) => ({ id, nameEn, nameAr: nameEn, code: String(id), sortOrder: id });
const zone = (id: number, regions: ReturnType<typeof region>[], fee = "25.00") => ({ id, outletId: 1, name: regions.map((r) => r.nameEn).join(", ") || "Drawn", fee, isActive: true, radiusKm: regions.length ? null : "5", regions });

function show() {
  render(
    <ToastProvider>
      <GetReadyDeliveryPage />
    </ToastProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listOutlets).mockResolvedValue([{ id: 1, name: "Main", active: true, pickupEnabled: false, deliveryEnabled: false }] as never);
  vi.mocked(api.getRegions).mockResolvedValue({ country: { code: "AE", regionLabel: "Emirate" }, regions: [region(1, "Dubai"), region(2, "Sharjah"), region(3, "Ajman")] } as never);
  vi.mocked(api.getShop).mockResolvedValue({ currency: "AED", deliveryHours: null } as never);
  vi.mocked(api.listDeliveryZones).mockResolvedValue([]);
});

describe("Set up delivery", () => {
  it("makes one area per emirate, repeats the last fee, then turns delivery on", async () => {
    const user = show();
    await user.click(await screen.findByRole("checkbox", { name: "Dubai" }));
    await user.type(screen.getByLabelText("Delivery fee for Dubai"), "25");
    await user.click(screen.getByRole("checkbox", { name: "Sharjah" }));
    expect(screen.getByLabelText("Delivery fee for Sharjah")).toHaveValue("25");
    await user.click(screen.getByRole("button", { name: "Sunday" }));
    await user.click(screen.getByRole("button", { name: "Save delivery" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
    expect(api.createDeliveryZone).toHaveBeenCalledTimes(2);
    expect(api.createDeliveryZone).toHaveBeenCalledWith(1, { name: "Dubai", fee: 25, isActive: true, regionIds: [1] });
    const hours = vi.mocked(api.updateShop).mock.calls[0][0];
    expect(hours.deliveryHours).toMatchObject({ mon: { open: "09:00", close: "18:00", closed: false }, sun: { closed: true } });
    expect(hours.pickupHours).toEqual(hours.deliveryHours);
    expect(api.updateOutlet).toHaveBeenCalledWith(1, { deliveryEnabled: true, pickupEnabled: false });
  });

  it("asks for a fee, and for at least one way to get an order out", async () => {
    const user = show();
    await user.click(await screen.findByRole("button", { name: "Save delivery" }));
    expect(screen.getByText("Tick at least one area, or let customers collect.")).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Dubai" }));
    await user.click(screen.getByRole("button", { name: "Save delivery" }));
    expect(screen.getByText("Write what delivery costs here. Use 0 for free.")).toBeInTheDocument();
    expect(api.createDeliveryZone).not.toHaveBeenCalled();
    expect(api.updateOutlet).not.toHaveBeenCalled();
  });

  it("changes and removes only its own areas, never one drawn by hand", async () => {
    vi.mocked(api.listDeliveryZones).mockResolvedValue([zone(10, [region(1, "Dubai")]), zone(11, [region(2, "Sharjah")]), zone(12, [])] as never);
    const user = show();
    const fee = await screen.findByLabelText("Delivery fee for Dubai");
    expect(fee).toHaveValue("25");
    await user.clear(fee);
    await user.type(fee, "30.5");
    await user.click(screen.getByRole("checkbox", { name: "Sharjah" }));
    await user.click(screen.getByRole("button", { name: "Save delivery" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(api.updateDeliveryZone).toHaveBeenCalledTimes(1);
    expect(api.updateDeliveryZone).toHaveBeenCalledWith(1, 10, { fee: 30.5, isActive: true });
    expect(vi.mocked(api.deleteDeliveryZone).mock.calls).toEqual([[1, 11]]);
    expect(api.createDeliveryZone).not.toHaveBeenCalled();
  });

  it("leaves hours alone when they differ from day to day", async () => {
    vi.mocked(api.getShop).mockResolvedValue({ currency: "AED", deliveryHours: { mon: { open: "12:00", close: "15:00", closed: false } } } as never);
    vi.mocked(api.listDeliveryZones).mockResolvedValue([zone(10, [region(1, "Dubai")])] as never);
    const user = show();
    expect(await screen.findByText(/different from day to day/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save delivery" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(api.updateShop).not.toHaveBeenCalled();
  });
});
