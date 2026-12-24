import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PhoneOrderCard from "./PhoneOrderCard";
import type { Order } from "@/lib/types";

const order = {
  id: 1,
  shopOrderNumber: 44,
  channel: "deliveroo",
  status: "pending",
  orderType: "pickup",
  customerName: "Deliveroo customer",
  currency: "AED",
  total: "80",
  paymentStatus: "paid",
  createdAt: new Date().toISOString(),
  orderitem: [],
  deliveryAssignment: { kind: "marketplace", provider: "deliveroo", riderStatus: null },
  marketplace: { id: 900, acceptBy: new Date(Date.now() + 6 * 60_000).toISOString() },
} as unknown as Order;
const on = () => ({ advance: vi.fn(), reject: vi.fn(), send: vi.fn(), collect: vi.fn() });

describe("PhoneOrderCard: a marketplace order", () => {
  it("is accepted or rejected from its own card, with the time left, and names its rider", async () => {
    const actions = on();
    render(<PhoneOrderCard order={order} ridersOn={false} canWork on={actions} />);
    expect(screen.getByRole("timer")).toHaveTextContent(/left/);
    expect(screen.queryByText(/pickup/)).not.toBeInTheDocument();
    expect(screen.getByText("Deliveroo rider")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    await userEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(actions.advance).toHaveBeenCalledWith(order);
    expect(actions.reject).toHaveBeenCalledWith(order);
    expect(screen.queryByRole("link", { name: "Accept or reject" })).not.toBeInTheDocument();
  });

  it("cannot be pressed twice while the marketplace is being asked", () => {
    render(<PhoneOrderCard order={order} ridersOn={false} canWork on={{ ...on(), busyId: 900 }} />);
    expect(screen.getByRole("button", { name: "Accepting" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled();
  });
});
