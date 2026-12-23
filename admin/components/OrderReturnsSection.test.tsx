import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import OrderReturnsSection from "./OrderReturnsSection";
import { ToastProvider } from "@/components/ui/Toast";
import type { Order } from "@/lib/types";

afterEach(cleanup);

const { confirmDialog, promptDialog } = vi.hoisted(() => ({ confirmDialog: vi.fn(), promptDialog: vi.fn() }));
vi.mock("@/lib/dialogs", () => ({ confirmDialog, promptDialog }));
vi.mock("@/lib/api", () => ({
  getOrderReturns: vi.fn(),
  createOrderReturn: vi.fn(),
  retryProviderRefund: vi.fn(),
  markRefunded: vi.fn(),
}));
import { getOrderReturns, markRefunded, retryProviderRefund } from "@/lib/api";

function deliveredOrder(): Order {
  return {
    id: 7,
    status: "delivered",
    orderitem: [
      { id: 1, productName: "Rose Bouquet", variantLabel: null, quantity: 2, priceAtPurchase: "50" },
    ],
  } as unknown as Order;
}

async function renderInitiating() {
  vi.mocked(getOrderReturns).mockResolvedValue([]);
  const user = userEvent.setup();
  render(
    <ToastProvider>
      <OrderReturnsSection order={deliveredOrder()} />
    </ToastProvider>,
  );
  await screen.findByText("No returns yet.");
  await user.click(screen.getByRole("button", { name: "Process return" }));
  return user;
}

describe("OrderReturnsSection — return reason picker", () => {
  it("renders the reason picker as a Combobox, not a native select", async () => {
    await renderInitiating();
    expect(screen.getByRole("combobox")).toBeInTheDocument();
    expect(document.querySelector("select")).not.toBeInTheDocument();
  });

  it("opens and selects a reason", async () => {
    const user = await renderInitiating();
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Wrong item" }));
    expect(screen.getByRole("combobox")).toHaveTextContent("Wrong item");
  });
});

describe("OrderReturnsSection: a card refund that failed", () => {
  const failed = {
    id: 31, orderId: 7, reason: "damaged", refundAmount: "50.00", refundMethod: "manual", providerRefundReference: null, providerRefundStatus: "failed", refundOpen: true,
    restocked: true, status: "completed", staff: { id: 1, name: "Sara" }, orderreturnitem: [], createdAt: "2026-12-20T09:00:00.000Z",
  };
  const show = (canManage: boolean) => {
    vi.mocked(getOrderReturns).mockResolvedValue([failed] as never);
    render(
      <ToastProvider>
        <OrderReturnsSection order={deliveredOrder()} canManage={canManage} />
      </ToastProvider>,
    );
  };

  it("never says refunded, and sends it again after a warning", async () => {
    confirmDialog.mockResolvedValue(true);
    vi.mocked(retryProviderRefund).mockResolvedValue({ ...failed, refundMethod: "provider", providerRefundStatus: "completed" } as never);
    show(true);
    expect(await screen.findByText(/This card refund failed/)).toBeInTheDocument();
    expect(screen.queryByText(/manual refund/)).not.toBeInTheDocument();
    vi.mocked(getOrderReturns).mockResolvedValue([{ ...failed, refundMethod: "provider", providerRefundStatus: "completed", refundOpen: false }] as never);
    await userEvent.click(screen.getByRole("button", { name: "Try the refund again" }));
    expect(confirmDialog.mock.calls[0][0].message).toContain("paid twice");
    await waitFor(() => expect(retryProviderRefund).toHaveBeenCalledWith(7, 31));
    expect(await screen.findByText(/refunded via gateway/)).toBeInTheDocument();
  });

  it("does nothing when the warning is refused", async () => {
    vi.mocked(retryProviderRefund).mockClear();
    confirmDialog.mockResolvedValue(false);
    show(true);
    await userEvent.click(await screen.findByRole("button", { name: "Try the refund again" }));
    expect(retryProviderRefund).not.toHaveBeenCalled();
  });

  it("shows the failure without the button to someone who cannot refund", async () => {
    show(false);
    expect(await screen.findByText(/This card refund failed/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try the refund again" })).not.toBeInTheDocument();
  });

  const showOne = (r: object) => {
    vi.mocked(getOrderReturns).mockResolvedValue([r] as never);
    render(
      <ToastProvider>
        <OrderReturnsSection order={deliveredOrder()} />
      </ToastProvider>,
    );
  };

  it("records a refund that was done in the gateway's own dashboard, with a note", async () => {
    promptDialog.mockResolvedValue("  Refunded in the Ziina dashboard ");
    const done = { ...failed, providerRefundStatus: null, refundOpen: false, manualRefundNote: "Refunded in the Ziina dashboard", manualRefundBy: "Sara", manualRefundAt: "2026-12-21T09:00:00.000Z" };
    vi.mocked(markRefunded).mockResolvedValue(done as never);
    showOne(failed);
    const button = await screen.findByRole("button", { name: "Mark as refunded" });
    vi.mocked(getOrderReturns).mockResolvedValue([done] as never);
    await userEvent.click(button);
    await waitFor(() => expect(markRefunded).toHaveBeenCalledWith(7, 31, "Refunded in the Ziina dashboard"));
    expect(await screen.findByText(/Refunded by hand by Sara on .*: Refunded in the Ziina dashboard/)).toBeInTheDocument();
    expect(screen.queryByText(/This card refund failed/)).not.toBeInTheDocument();
  });

  it("records nothing without a note", async () => {
    vi.mocked(markRefunded).mockClear();
    promptDialog.mockResolvedValue("  ");
    showOne(failed);
    await userEvent.click(await screen.findByRole("button", { name: "Mark as refunded" }));
    expect(markRefunded).not.toHaveBeenCalled();
  });

  it("offers a way out of a retry that never finished, but not while one is under way", async () => {
    showOne({ ...failed, providerRefundStatus: "retrying", refundOpen: true });
    expect(await screen.findByText(/The last try did not finish/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark as refunded" })).toBeInTheDocument();
    cleanup();
    showOne({ ...failed, providerRefundStatus: "retrying", refundOpen: false });
    expect(await screen.findByText(/is being sent now/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark as refunded" })).not.toBeInTheDocument();
  });
});
