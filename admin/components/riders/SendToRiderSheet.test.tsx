import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { RiderState } from "@/lib/riders";

const api = vi.hoisted(() => ({ getRiderState: vi.fn(), sendToRider: vi.fn(), riderOrderAction: vi.fn(), getSliderStatus: vi.fn(), getShopBasics: vi.fn(), listLiveOffers: vi.fn() }));
vi.mock("@/lib/api", () => api);
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { role: "cashier" } }) }));

import SendToRiderSheet from "./SendToRiderSheet";

const rider = (driverId: number, name: string, more = {}) => ({ driverId, name, isOnline: true, activeOrders: 0, full: false, coversArea: true, ...more });
const state = (more: object = {}) =>
  ({
    orderId: 7, orderNumber: 12, area: "JLT", distanceKm: 6.3, readyAt: null, blocked: null, offer: null, assigned: null,
    riders: [rider(1, "Ahmed Karim"), rider(2, "Bilal Iqbal", { coversArea: false })],
    counts: { all: 2, area: 1 },
    settings: { defaultMode: "all", acceptEnabled: true, acceptSeconds: 60 },
    ...more,
  }) as unknown as RiderState;
const offer = { id: 3, status: "open", secondsLeft: 40, acceptSeconds: 60, attention: null, sendAt: null, mode: "all", riders: [{ driverId: 1, name: "Ahmed Karim", status: "offered", reason: null }] };

const show = (props = {}) => render(<SendToRiderSheet orderId={7} onClose={vi.fn()} onChanged={vi.fn()} {...props} />);

beforeEach(() => {
  vi.clearAllMocks();
  api.getSliderStatus.mockResolvedValue({ status: "disconnected" });
  api.getRiderState.mockResolvedValue(state());
  api.sendToRider.mockResolvedValue(state({ offer }));
  api.riderOrderAction.mockResolvedValue(state());
});
afterEach(cleanup);

describe("SendToRiderSheet", () => {
  it("offers to everybody online with the chosen time", async () => {
    show();
    fireEvent.click(await screen.findByLabelText("More time"));
    fireEvent.click(screen.getByRole("button", { name: "Send to 2 riders" }));
    await screen.findByText("Offered to riders");
    expect(api.sendToRider).toHaveBeenCalledWith(expect.objectContaining({ orderId: 7, mode: "all", acceptSeconds: 75, replace: false }));
  });

  it("says when nobody covers the area and does not send", async () => {
    api.getRiderState.mockResolvedValue(state({ counts: { all: 2, area: 0 } }));
    show();
    fireEvent.click(await screen.findByRole("radio", { name: /Offer by area/ }));
    expect(screen.getByText("No online rider covers JLT")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Nobody covers this area" })).toHaveProperty("disabled", true);
  });

  it("gives the order straight to one chosen rider and closes", async () => {
    const onClose = vi.fn();
    show({ onClose });
    fireEvent.click(await screen.findByRole("radio", { name: /Choose a rider/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Bilal/ }));
    expect(screen.queryByText("Time to accept")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Give it to Bilal" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.sendToRider).toHaveBeenCalledWith(expect.objectContaining({ mode: "direct", driverIds: [2] }));
  });

  it("cancels a running offer, and replaces it when sent to someone else", async () => {
    api.getRiderState.mockResolvedValue(state({ offer }));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Send to someone else" }));
    fireEvent.click(screen.getByRole("button", { name: "Send to 2 riders" }));
    await waitFor(() => expect(api.sendToRider).toHaveBeenCalledWith(expect.objectContaining({ replace: true })));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel the offer" }));
    await waitFor(() => expect(api.riderOrderAction).toHaveBeenCalledWith(7, "cancel"));
  });

  it("shows why it did not work", async () => {
    api.sendToRider.mockRejectedValue(new Error("Already taken"));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Send to 2 riders" }));
    expect(await screen.findByText("Already taken")).toBeTruthy();
  });

  it("offers Slider only when the shop is connected", async () => {
    const onSlider = vi.fn();
    api.getSliderStatus.mockResolvedValue({ status: "connected" });
    show({ onSlider });
    fireEvent.click(await screen.findByRole("radio", { name: /Slider courier/ }));
    fireEvent.click(screen.getByRole("button", { name: "Book a Slider rider" }));
    expect(onSlider).toHaveBeenCalled();
    expect(api.sendToRider).not.toHaveBeenCalled();
  });
});
