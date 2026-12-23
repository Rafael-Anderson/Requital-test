import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DriversPage from "@/app/orders/drivers/page";
import { ToastProvider } from "@/components/ui/Toast";

let role = "admin";
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { id: 1, name: "A", role } }) }));
vi.mock("@/lib/outlet-context", () => ({ useOutletFilter: () => ({ selectedOutletId: 4, outlets: [{ id: 4, name: "Marina" }] }) }));
vi.mock("@/components/OrdersTabs", () => ({ default: () => null }));
vi.mock("@/components/BranchBar", () => ({ default: () => null }));
vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  getShopBasics: vi.fn(),
  getRiderBoard: vi.fn(),
  receiveRiderCash: vi.fn(),
  listDrivers: vi.fn(),
}));
import { ApiError, getRiderBoard, getShopBasics, listDrivers, receiveRiderCash } from "@/lib/api";

const rider = (over: object) => ({
  id: 1, name: "Bilal Iqbal", phone: "+971500000001", active: true, userId: 9, invitePending: false, isOnline: true, lastSeenAt: null,
  outletIds: [4], areas: ["JLT"], activeOrders: 2, deliveredToday: 5, cashHeld: [{ currency: "KWD", amount: "10.250", deliveries: 2 }], ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  role = "admin";
  vi.mocked(getShopBasics).mockResolvedValue({ riderAccounts: true } as never);
  vi.mocked(getRiderBoard).mockResolvedValue({
    riders: [rider({}), rider({ id: 2, name: "Old Driver", userId: null, isOnline: false, areas: [], activeOrders: 0, deliveredToday: 1, cashHeld: [{ currency: "AED", amount: "0.10", deliveries: 1 }] })],
    handovers: [{ id: 3, driverId: 1, name: "Bilal Iqbal", currency: "AED", expected: "100.00", received: "90.00", difference: "-10.00", note: "Gave change", receivedBy: "Sara", createdAt: "2026-12-23T09:00:00.000Z" }],
  });
  vi.mocked(receiveRiderCash).mockResolvedValue({});
});
afterEach(cleanup);

const open = () => render(<ToastProvider><DriversPage /></ToastProvider>);
const phone = async () => within(await screen.findByRole("list", { name: "Riders" }));

describe("Riders page", () => {
  it("shows who is online, their orders, areas and cash, each currency apart", async () => {
    open();
    expect(await screen.findByRole("heading", { name: "Riders" })).toBeInTheDocument();
    const list = await phone();
    expect(list.getByText("Online")).toBeInTheDocument();
    expect(list.getByText("No login yet")).toBeInTheDocument();
    expect(list.getByText("JLT")).toBeInTheDocument();
    expect(list.getByText("Every area")).toBeInTheDocument();
    expect(screen.getByText("Delivered today", { selector: "dt" }).parentElement).toHaveTextContent("6");
    const total = screen.getByText("Cash held", { selector: "dt" }).parentElement!;
    expect(total).toHaveTextContent("10.250");
    expect(total).toHaveTextContent("0.10");
    expect(getRiderBoard).toHaveBeenCalledWith(4);
    expect(screen.getByText(/10\.00 AED less than expected/)).toBeInTheDocument();
    expect(screen.getByText("Gave change")).toBeInTheDocument();
  });

  it("asks for a note when the counted cash is different, then saves both amounts", async () => {
    const user = userEvent.setup();
    open();
    await user.click((await phone()).getByRole("button", { name: "Cash received from Bilal Iqbal" }));
    const dialog = within(await screen.findByRole("dialog"));
    const counted = dialog.getByLabelText("Cash you counted (KWD)");
    await user.clear(counted);
    await user.type(counted, "10.200");
    expect(dialog.getByText("0.050 KWD less than expected")).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Cash received" }));
    expect(receiveRiderCash).not.toHaveBeenCalled();
    await user.type(dialog.getByLabelText("Why is it different?"), "No change");
    await user.click(dialog.getByRole("button", { name: "Cash received" }));
    await waitFor(() =>
      expect(receiveRiderCash).toHaveBeenCalledWith({ driverId: 1, outletId: 4, currency: "KWD", expected: "10.250", received: "10.200", note: "No change" }),
    );
    await waitFor(() => expect(getRiderBoard).toHaveBeenCalledTimes(2));
  });

  it("loads the new amount when a delivery closed meanwhile", async () => {
    vi.mocked(receiveRiderCash).mockRejectedValue(new ApiError("The amount changed since you opened this. Check it again", 409, "cash_changed"));
    const user = userEvent.setup();
    open();
    await user.click((await phone()).getByRole("button", { name: "Cash received from Bilal Iqbal" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cash received" }));
    expect(await screen.findByText(/amount changed/)).toBeInTheDocument();
    await waitFor(() => expect(getRiderBoard).toHaveBeenCalledTimes(2));
  });

  it("sends a branch account to the old add form, and an admin to the Team page", async () => {
    open();
    expect(await screen.findByRole("link", { name: "Add a rider" })).toHaveAttribute("href", "/settings/users");
    cleanup();
    role = "branch";
    open();
    expect(await screen.findByRole("button", { name: "Add driver" })).toBeInTheDocument();
  });

  it("offers Try again when the list cannot load", async () => {
    vi.mocked(getRiderBoard).mockRejectedValue(new Error("down"));
    open();
    expect(await screen.findByRole("button", { name: /try again/i })).toBeInTheDocument();
  });

  it("stays the plain driver list for a shop without rider accounts", async () => {
    vi.mocked(getShopBasics).mockResolvedValue({ riderAccounts: false } as never);
    vi.mocked(listDrivers).mockResolvedValue([]);
    open();
    expect(await screen.findByRole("heading", { name: "Drivers" })).toBeInTheDocument();
    expect(getRiderBoard).not.toHaveBeenCalled();
  });
});
