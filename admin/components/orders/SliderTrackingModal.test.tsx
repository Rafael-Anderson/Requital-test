import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import type { SliderTracking } from "@/lib/types";

vi.mock("@/lib/api", () => ({ getSliderTracking: vi.fn() }));
vi.mock("./SliderTrackingMap", () => ({
  default: ({ dropoff, rider }: { dropoff: { latitude: number | null }; rider: unknown }) => (
    <div data-testid="map-stub" data-dropoff={String(dropoff?.latitude)} data-rider={rider ? "yes" : "no"} />
  ),
}));

import { getSliderTracking } from "@/lib/api";
import SliderTrackingModal, { SLIDER_TRACKING_REFRESH_MS, trackingSteps } from "./SliderTrackingModal";

const base: SliderTracking = {
  orderId: 9,
  shopOrderNumber: 42,
  sliderOrderNumber: 61841588,
  status: "searching_rider",
  reportedStatus: "searching_rider",
  unknownStatus: null,
  trackingUrl: "https://slider-app.com/t/abc",
  vehicleType: "bike",
  etaMinutes: null,
  stages: {
    dispatchedAt: "2026-12-02T08:00:00.000Z",
    riderAssignedAt: null,
    pickedUpAt: null,
    startedAt: null,
    reachedAt: null,
    completedAt: null,
    failedAt: null,
  },
  failureReason: null,
  deliveredOutcome: null,
  rider: null,
  pickup: { address: "Marina Shop, Dubai Marina", latitude: 25.08, longitude: 55.14 },
  dropoff: { address: "Villa 7, Jumeirah 1", latitude: 25.2, longitude: 55.27 },
  recipientPhone: "+971507654321",
  cod: { type: "cash", amount: "120", currency: "AED", collectedAt: null },
  statusChangedAt: null,
  lastReportAt: null,
  lastPolledAt: null,
  refreshed: true,
};

function renderWith(data: SliderTracking) {
  vi.mocked(getSliderTracking).mockResolvedValue(data);
  return render(<SliderTrackingModal orderId={9} onClose={() => {}} />);
}

describe("SliderTrackingModal", () => {
  beforeEach(() => vi.mocked(getSliderTracking).mockReset());
  afterEach(() => vi.useRealTimers());

  it("no rider yet: waiting state, cash to collect, map with the drop-off pin, and Slider's page one click away", async () => {
    renderWith(base);
    expect(await screen.findByTestId("slider-tracking")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Slider delivery 61841588" })).toBeInTheDocument();
    expect(within(screen.getByTestId("slider-rider")).getByText("No rider assigned yet.")).toBeInTheDocument();
    expect(screen.getByTestId("slider-cod")).toHaveTextContent("not collected yet");
    expect(screen.getByTestId("map-stub").getAttribute("data-dropoff")).toBe("25.2");
    expect(screen.getByTestId("map-stub").getAttribute("data-rider")).toBe("no");
    const link = screen.getByTestId("slider-open-page");
    expect(link).toHaveAttribute("href", "https://slider-app.com/t/abc");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveTextContent("Open Slider tracking page");
    // The first load is the logged "open"; Slider's page is never iframed.
    expect(getSliderTracking).toHaveBeenCalledWith(9, { refresh: true, open: true });
    expect(document.querySelector("iframe")).toBeNull();
    expect(screen.getByRole("link", { name: "+971507654321" })).toHaveAttribute("href", "tel:+971507654321");
  });

  it("rider assigned and on the way: name, tap-to-call phone, vehicle, ETA and the rider on the map", async () => {
    renderWith({
      ...base,
      status: "in_transit",
      etaMinutes: 12,
      stages: { ...base.stages, riderAssignedAt: "2026-12-02T08:05:00.000Z", pickedUpAt: "2026-12-02T08:20:00.000Z", startedAt: "2026-12-02T08:21:00.000Z" },
      rider: { name: "Omar Khalid", phone: "+971500000001", vehicle: "Bike", latitude: 25.15, longitude: 55.2 },
    });
    const rider = await screen.findByTestId("slider-rider");
    expect(rider).toHaveTextContent("Omar Khalid");
    expect(rider).toHaveTextContent("Bike");
    expect(within(rider).getByRole("link", { name: "+971500000001" })).toHaveAttribute("href", "tel:+971500000001");
    expect(screen.getByTestId("slider-eta")).toHaveTextContent("About 12 min");
    expect(screen.getByTestId("map-stub").getAttribute("data-rider")).toBe("yes");
    const done = Array.from(screen.getByTestId("slider-steps").querySelectorAll("li")).map((li) => [li.textContent?.split(/\d/)[0], li.getAttribute("data-done")]);
    expect(done.slice(0, 4).every(([, d]) => d === "true")).toBe(true);
    expect(done[4][1]).toBe("false");
  });

  it("completed: every step done with times, cash collected by the Slider rider, no ETA", async () => {
    renderWith({
      ...base,
      status: "delivered",
      etaMinutes: 3,
      stages: {
        dispatchedAt: "2026-12-02T08:00:00.000Z",
        riderAssignedAt: "2026-12-02T08:05:00.000Z",
        pickedUpAt: "2026-12-02T08:20:00.000Z",
        startedAt: "2026-12-02T08:21:00.000Z",
        reachedAt: "2026-12-02T08:40:00.000Z",
        completedAt: "2026-12-02T08:45:00.000Z",
        failedAt: null,
      },
      rider: { name: "Omar Khalid", phone: null, vehicle: null, latitude: null, longitude: null },
      cod: { ...base.cod!, collectedAt: "2026-12-02T08:45:00.000Z" },
    });
    const steps = await screen.findByTestId("slider-steps");
    expect(Array.from(steps.querySelectorAll("li")).every((li) => li.getAttribute("data-done") === "true")).toBe(true);
    expect(steps).toHaveTextContent("Completed");
    expect(screen.getByTestId("slider-cod")).toHaveTextContent("collected by the Slider rider");
    expect(screen.queryByTestId("slider-eta")).toBeNull();
  });

  it("failed: the reason is shown and the last step is the failure, not Completed", async () => {
    renderWith({
      ...base,
      status: "return_trip_started",
      failureReason: "Slider: the rider could not deliver and is bringing the order back to the shop",
      stages: { ...base.stages, riderAssignedAt: "2026-12-02T08:05:00.000Z", failedAt: "2026-12-02T09:00:00.000Z" },
      rider: { name: "Omar Khalid", phone: "+971500000001", vehicle: "Bike", latitude: null, longitude: null },
    });
    expect(await screen.findByTestId("slider-failure")).toHaveTextContent("bringing the order back");
    const steps = screen.getByTestId("slider-steps");
    expect(steps).toHaveTextContent("Not delivered, returning");
    expect(steps).not.toHaveTextContent("Completed");
  });

  it("an unknown Slider status is shown as such", async () => {
    renderWith({ ...base, unknownStatus: "rider_on_break" });
    expect(await screen.findByTestId("slider-unknown-status")).toHaveTextContent("rider_on_break");
  });

  it("refreshes every 25 seconds while open (not logged again) and stops when closed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(getSliderTracking).mockResolvedValue(base);
    const { unmount } = render(<SliderTrackingModal orderId={9} onClose={() => {}} />);
    await act(async () => {});
    expect(getSliderTracking).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(SLIDER_TRACKING_REFRESH_MS);
    });
    expect(getSliderTracking).toHaveBeenCalledTimes(2);
    expect(getSliderTracking).toHaveBeenLastCalledWith(9, { refresh: true, open: false });
    unmount();
    await act(async () => {
      vi.advanceTimersByTime(SLIDER_TRACKING_REFRESH_MS * 3);
    });
    expect(getSliderTracking).toHaveBeenCalledTimes(2);
    expect(SLIDER_TRACKING_REFRESH_MS).toBeGreaterThanOrEqual(20_000);
    expect(SLIDER_TRACKING_REFRESH_MS).toBeLessThanOrEqual(30_000);
  });

  it("trackingSteps ends with Cancelled for a cancelled delivery", () => {
    expect(trackingSteps({ ...base, status: "cancelled" }).at(-1)?.label).toBe("Cancelled");
  });
});
