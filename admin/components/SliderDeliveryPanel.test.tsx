import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Order } from "@/lib/types";

vi.mock("@/lib/api", () => ({ cancelSliderDelivery: vi.fn(), getSliderSettings: vi.fn() }));
vi.mock("@/components/orders/SliderTrackingModal", () => ({
  default: ({ orderId }: { orderId: number }) => <div data-testid="tracking-popup">popup {orderId}</div>,
}));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => vi.fn() }));

import SliderDeliveryPanel from "./SliderDeliveryPanel";

const order = {
  id: 77,
  externaldelivery: {
    id: 1,
    orderId: 77,
    carrier: "Slider",
    vehicleType: "bike",
    price: "12",
    destination: "x",
    status: "in_transit",
    createdAt: "2026-12-02T08:00:00.000Z",
    provider: "slider",
    sliderOrderNumber: 5,
    trackingUrl: "https://slider-app.com/t/abc",
    driverName: "Omar",
    driverPhone: null,
    driverLat: null,
    driverLng: null,
    estimatedDeliveryMinutes: null,
    currency: "AED",
    codCollectedAt: "2026-12-02T09:00:00.000Z",
    codAmount: "120",
  },
} as unknown as Order;

describe("SliderDeliveryPanel", () => {
  it("Track delivery opens the in-app popup; it is a button, not a link to Slider's page", async () => {
    const open = vi.spyOn(window, "open");
    render(<SliderDeliveryPanel order={order} onChanged={() => {}} />);
    const button = screen.getByTestId("open-slider-tracking");
    expect(button.tagName).toBe("BUTTON");
    expect(screen.queryByRole("link", { name: "Track delivery" })).toBeNull();
    await userEvent.click(button);
    expect(screen.getByTestId("tracking-popup")).toHaveTextContent("popup 77");
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it("shows the cash collected by the Slider rider", () => {
    render(<SliderDeliveryPanel order={order} onChanged={() => {}} />);
    expect(screen.getByTestId("slider-cash-collected")).toHaveTextContent("Cash collected by Slider rider");
  });
});
