import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import OrderMoneyBack from "./OrderMoneyBack";
import { ToastProvider } from "@/components/ui/Toast";
import type { MoneyBack } from "@/lib/types";

const { confirmDialog, promptDialog, getMoneyBack, giveMoneyBack } = vi.hoisted(() => ({
  confirmDialog: vi.fn(),
  promptDialog: vi.fn(),
  getMoneyBack: vi.fn(),
  giveMoneyBack: vi.fn(),
}));
vi.mock("@/lib/dialogs", () => ({ confirmDialog, promptDialog }));
vi.mock("@/lib/api", () => ({ getMoneyBack, giveMoneyBack }));

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

const owes = (more: Partial<MoneyBack> = {}): MoneyBack => ({
  currency: "KWD", owed: "2.510", paid: "3.765", costsNow: "1.255", gateway: "stripe", given: [], ...more,
});
const order = { id: 7, total: "1.255", status: "confirmed", paymentStatus: "paid" } as never;
const show = (canManage = true) =>
  render(
    <ToastProvider>
      <OrderMoneyBack order={order} canManage={canManage} />
    </ToastProvider>,
  );

describe("OrderMoneyBack", () => {
  it("takes no room when nothing is owed and nothing was given back", async () => {
    getMoneyBack.mockResolvedValue(owes({ owed: "0.000" }));
    show();
    await waitFor(() => expect(getMoneyBack).toHaveBeenCalled());
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("asks first, then sends exactly the amount the server said, as text", async () => {
    getMoneyBack.mockResolvedValue(owes());
    giveMoneyBack.mockResolvedValue(owes({ owed: "0.000", given: [{ id: 1, amount: "2.510", status: "completed", note: null, staffName: "Mona", createdAt: "2027-01-02T10:00:00Z" }] }));
    show();
    const button = await screen.findByRole("button", { name: /^Refund/ });
    confirmDialog.mockResolvedValueOnce(false);
    await userEvent.click(button);
    expect(giveMoneyBack).not.toHaveBeenCalled();
    confirmDialog.mockResolvedValueOnce(true);
    await userEvent.click(button);
    expect(giveMoneyBack).toHaveBeenCalledWith(7, { amount: "2.510", how: "gateway", note: undefined });
    expect(await screen.findByText(/sent back by Mona/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers only the by-hand way when the payment cannot be sent back from here, and needs a note", async () => {
    getMoneyBack.mockResolvedValue(owes({ gateway: null }));
    giveMoneyBack.mockResolvedValue(owes({ owed: "0.000" }));
    show();
    const button = await screen.findByRole("button", { name: "Already given back" });
    expect(screen.queryByRole("button", { name: /^Refund/ })).not.toBeInTheDocument();
    promptDialog.mockResolvedValueOnce(" ");
    await userEvent.click(button);
    expect(giveMoneyBack).not.toHaveBeenCalled();
    promptDialog.mockResolvedValueOnce("cash in the shop");
    await userEvent.click(button);
    expect(giveMoneyBack).toHaveBeenCalledWith(7, { amount: "2.510", how: "by_hand", note: "cash in the shop" });
  });

  it("warns before trying a failed refund again", async () => {
    getMoneyBack.mockResolvedValue(owes({ given: [{ id: 1, amount: "2.510", status: "failed", note: null, staffName: "Mona", createdAt: "2027-01-02T10:00:00Z" }] }));
    confirmDialog.mockResolvedValue(false);
    show();
    await userEvent.click(await screen.findByRole("button", { name: /^Refund/ }));
    expect(confirmDialog.mock.calls[0][0].message).toContain("did not go through");
  });

  it("shows staff who may not refund what is owed, without a button", async () => {
    getMoneyBack.mockResolvedValue(owes());
    show(false);
    expect(await screen.findByRole("region", { name: "Money owed back" })).toHaveTextContent("You owe the customer");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
