import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ getDeliverooWebhookCalls: vi.fn() }));
vi.mock("@/lib/platform-api", () => api);

import DeliverooWebhookCallsCard from "./DeliverooWebhookCallsCard";

const call = {
  id: 1,
  accepted: false,
  environment: "sandbox",
  address: "riders",
  statusCode: 401,
  reason: "signature_mismatch",
  payloadType: "event/rider.status_update",
  bodyBytes: 412,
  secretLabel: null,
  repeats: 7,
  receivedAt: "2026-12-23T05:00:00Z",
};

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

describe("DeliverooWebhookCallsCard", () => {
  it("shows refused and accepted calls, why, and which secret matched", async () => {
    api.getDeliverooWebhookCalls.mockResolvedValue([
      call,
      { ...call, id: 2, accepted: true, statusCode: 200, reason: null, secretLabel: "test", address: "picking", repeats: 0 },
      { ...call, id: 3, reason: "server_error", statusCode: 500, payloadType: null, bodyBytes: null, repeats: 0 },
    ]);
    render(<DeliverooWebhookCallsCard />);
    expect(await screen.findByText("sandbox/picking")).toBeInTheDocument();
    expect(screen.getByText("Refused 401")).toBeInTheDocument();
    expect(screen.getByText("Signature does not match any secret saved here")).toBeInTheDocument();
    expect(screen.getByText("and 7 more like this")).toBeInTheDocument();
    expect(screen.getByText('Matched "test" secret')).toBeInTheDocument();
    expect(screen.getByText("Failed 500")).toBeInTheDocument();
  });

  it("Refresh loads the list again", async () => {
    api.getDeliverooWebhookCalls.mockResolvedValueOnce([]).mockResolvedValueOnce([call]);
    render(<DeliverooWebhookCallsCard />);
    expect(await screen.findByText("No calls recorded yet.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("sandbox/riders")).toBeInTheDocument();
  });

  it("a failed load says so and can be retried", async () => {
    api.getDeliverooWebhookCalls.mockRejectedValueOnce(new Error("x")).mockResolvedValueOnce([call]);
    render(<DeliverooWebhookCallsCard />);
    fireEvent.click(await screen.findByRole("button", { name: /again|retry/i }));
    await waitFor(() => expect(screen.getByText("sandbox/riders")).toBeInTheDocument());
  });
});
