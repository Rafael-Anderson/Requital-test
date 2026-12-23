import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ getDeliverooSandbox: vi.fn(), runDeliverooSandbox: vi.fn() }));
vi.mock("@/lib/platform-api", () => api);

vi.mock("./DeliverooWebhookCallsCard", () => ({ default: () => null }));

import DeliverooSandboxCard from "./DeliverooSandboxCard";

const state = {
  available: true,
  connections: [{ id: 7, locationId: "101" }],
  orders: [
    {
      id: 31,
      displayId: "D31",
      externalOrderId: "ord-31",
      status: "placed",
      justInTime: true,
      receivedAt: "2026-12-22T10:00:00Z",
      items: [
        { id: "it-1", name: "Roses", quantity: 2, barcode: "629000000001" },
        { id: "it-2", name: "Vase", quantity: 1, barcode: null },
      ],
    },
  ],
};

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  api.runDeliverooSandbox.mockResolvedValue({ ok: true, message: "Deliveroo has 1 open order at this location.", lines: ["#D31 ord-31"] });
});

describe("DeliverooSandboxCard", () => {
  it("renders nothing for a shop that is not in sandbox mode", async () => {
    api.getDeliverooSandbox.mockResolvedValue({ available: false });
    const { container } = render(<DeliverooSandboxCard shopId={1} />);
    await waitFor(() => expect(container.textContent).toBe(""));
  });

  it("fetches the active orders of a location and shows the answer", async () => {
    api.getDeliverooSandbox.mockResolvedValue(state);
    render(<DeliverooSandboxCard shopId={1} />);
    fireEvent.click(await screen.findByRole("button", { name: "Fetch active orders (location 101)" }));
    await waitFor(() => expect(api.runDeliverooSandbox).toHaveBeenCalledWith(1, { action: "active_orders", connectionId: 7 }));
    expect(await screen.findByText("#D31 ord-31")).toBeInTheDocument();
  });

  it("sends a scan with the item's own barcode, and blocks it when there is none", async () => {
    api.getDeliverooSandbox.mockResolvedValue(state);
    render(<DeliverooSandboxCard shopId={1} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send item as scanned" }));
    await waitFor(() =>
      expect(api.runDeliverooSandbox).toHaveBeenCalledWith(1, { action: "item_scan", orderId: 31, itemId: "it-1", barcode: "629000000001" }),
    );
    await screen.findByText("#D31 ord-31");
    fireEvent.change(screen.getByLabelText("Item"), { target: { value: "it-2" } });
    expect(screen.getByRole("button", { name: "Send item as scanned" })).toBeDisabled();
  });
});
