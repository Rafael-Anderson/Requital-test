import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import OrdersPage from "./page";
import { ToastProvider } from "@/components/ui/Toast";
import { acceptChannelOrder, cancelOrder, getShop, listOrders, rejectChannelOrder, updateOrderStatus } from "@/lib/api";
import type { Order } from "@/lib/types";

vi.mock("@/lib/api", () => ({
  getShopBasics: async () => ({ riderAccounts: false }),
  getShop: vi.fn(),
  listOrders: vi.fn(),
  cancelOrder: vi.fn(),
  updateOrderStatus: vi.fn(),
  acceptChannelOrder: vi.fn(),
  rejectChannelOrder: vi.fn(),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { role: "admin" } }),
}));

vi.mock("@/lib/outlet-context", () => ({
  useOutletFilter: () => ({ selectedOutletId: null }),
}));

vi.mock("@/components/OutletSwitcher", () => ({ default: () => null }));

// The page's ?orderId= deep-link support (NewOrderBanner's "View order"
// action) needs useSearchParams(), which throws outside a real Next router
// context — mocked here the same way every other reason to touch this page
// stays test-friendly, rather than pulling in Next's router test harness
// for one hook.
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/orders",
  useRouter: () => ({ replace: () => {} }),
}));

vi.mock("@/components/OrderDetailModal", () => ({
  default: ({ orderId }: { orderId: number | null }) =>
    orderId === null ? null : <div>ADVANCED-MODAL-{orderId}</div>,
}));

const order: Order = {
  id: 101,
  shopOrderNumber: 7,
  currency: "AED",
  outletId: 1,
  customerName: "Sara Ahmed",
  customerPhone: "+971500000000",
  customerEmail: null,
  customerAddress: "123 Street",
  area: null,
  deliveryDate: "2026-08-05",
  deliveryTimeSlot: "10am-12pm",
  deliveryNotes: null,
  receiverMessage: null,
  channel: null,
  orderType: null,
  status: "pending",
  paymentStatus: "paid",
  paymentMethod: null,
  cashCollectedAt: null,
  cashCollectedBy: null,
  cashCollectedByName: null,
  deliveryFee: "10",
  total: "150.00",
  createdAt: new Date().toISOString(),
  trackingToken: null,
  paymentLinkToken: null,
  paymentLinkExpiresAt: null,
  orderitem: [],
};

function renderPage() {
  return render(
    <ToastProvider>
      <OrdersPage />
    </ToastProvider>,
  );
}

describe("OrdersPage — the same screen for every shop, whatever its editor mode", () => {
  it("simple mode: shows the Order History tab (tabs are the same in both modes)", async () => {
    vi.mocked(getShop).mockResolvedValue({ productEditorMode: "simple" } as never);
    vi.mocked(listOrders).mockResolvedValue({ data: [order], total: 1 } as never);
    renderPage();

    await waitFor(() => expect(screen.getByText("Sara Ahmed")).toBeInTheDocument());
    expect(screen.getByText("Order History")).toBeInTheDocument();
  });

  it("simple mode: shows the delivery date and 'Ordered ago' on the card, like every other shop", async () => {
    vi.mocked(getShop).mockResolvedValue({ productEditorMode: "simple" } as never);
    vi.mocked(listOrders).mockResolvedValue({ data: [order], total: 1 } as never);
    renderPage();

    await waitFor(() => expect(screen.getByText("Sara Ahmed")).toBeInTheDocument());
    expect(screen.getByText(/10am-12pm/)).toBeInTheDocument();
    expect(screen.getByText(/Ordered/)).toBeInTheDocument();
  });

  it("simple mode: clicking an order opens the full detail modal (there is no condensed one)", async () => {
    const user = userEvent.setup();
    vi.mocked(getShop).mockResolvedValue({ productEditorMode: "simple" } as never);
    vi.mocked(listOrders).mockResolvedValue({ data: [order], total: 1 } as never);
    renderPage();

    await waitFor(() => expect(screen.getByText("Sara Ahmed")).toBeInTheDocument());
    await user.click(screen.getByText("Sara Ahmed"));
    expect(await screen.findByText("ADVANCED-MODAL-101")).toBeInTheDocument();
  });

  it("advanced mode: shows the Order History tab", async () => {
    vi.mocked(getShop).mockResolvedValue({ productEditorMode: "advanced" } as never);
    vi.mocked(listOrders).mockResolvedValue({ data: [order], total: 1 } as never);
    renderPage();

    await waitFor(() => expect(screen.getByText("Order History")).toBeInTheDocument());
  });

  it("advanced mode: shows delivery date and 'Ordered ago' on the card", async () => {
    vi.mocked(getShop).mockResolvedValue({ productEditorMode: "advanced" } as never);
    vi.mocked(listOrders).mockResolvedValue({ data: [order], total: 1 } as never);
    renderPage();

    await waitFor(() => expect(screen.getByText(/10am-12pm/)).toBeInTheDocument());
    expect(screen.getByText(/Ordered/)).toBeInTheDocument();
  });

  it("advanced mode: clicking an order opens the full detail modal", async () => {
    const user = userEvent.setup();
    vi.mocked(getShop).mockResolvedValue({ productEditorMode: "advanced" } as never);
    vi.mocked(listOrders).mockResolvedValue({ data: [order], total: 1 } as never);
    renderPage();

    await waitFor(() => expect(screen.getByText("Sara Ahmed")).toBeInTheDocument());
    await user.click(screen.getByText("Sara Ahmed"));
    expect(await screen.findByText("ADVANCED-MODAL-101")).toBeInTheDocument();
  });
});

describe("OrdersPage kanban on a phone", () => {
  it("is a snapping scroller whose columns leave the next one peeking, with an edge fade", async () => {
    vi.mocked(getShop).mockResolvedValue({ productEditorMode: "advanced" } as never);
    vi.mocked(listOrders).mockResolvedValue({ data: [order], total: 1 } as never);
    renderPage();
    await waitFor(() => expect(screen.getByText("Sara Ahmed")).toBeInTheDocument());
    const board = screen.getByText("New Orders").closest("[data-scroll-fade]") as HTMLElement;
    expect(board.className).toContain("snap-x");
    expect(board.className).toContain("snap-mandatory");
    const columns = Array.from(board.children) as HTMLElement[];
    expect(columns).toHaveLength(4);
    for (const col of columns) {
      // 85% of the board: the next column's edge is always visible on a phone
      expect(col.className).toContain("basis-[85%]");
      expect(col.className).toContain("snap-start");
    }
  });
});

describe("OrdersPage: marketplace orders on the board", () => {
  it("a pending order with no marketplace row to answer shows its source and sends you to the desk instead of Advance/Cancel", async () => {
    vi.mocked(getShop).mockResolvedValue({ productEditorMode: "advanced" } as never);
    vi.mocked(listOrders).mockResolvedValue({ data: [{ ...order, channel: "deliveroo", status: "pending" }], total: 1 } as never);
    renderPage();
    await waitFor(() => expect(screen.getByText("Sara Ahmed")).toBeInTheDocument());
    expect(screen.getByText("Deliveroo")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Accept or reject" })).toHaveAttribute("href", "/orders/marketplace");
    expect(screen.queryByRole("button", { name: "Cancel order" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
  });

  it("Accept and Reject on the card tell the marketplace about that exact order", async () => {
    const user = userEvent.setup();
    const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
    vi.mocked(listOrders).mockResolvedValue({
      data: [
        { ...order, id: 1, shopOrderNumber: 30, channel: "deliveroo", marketplace: { id: 900, acceptBy: at(-3000) } },
        { ...order, id: 2, shopOrderNumber: 44, channel: "deliveroo", marketplace: { id: 901, acceptBy: at(6) } },
      ],
      total: 2,
    } as never);
    vi.mocked(acceptChannelOrder).mockResolvedValue({} as never);
    vi.mocked(rejectChannelOrder).mockResolvedValue({} as never);
    renderPage();
    const [first, second] = await screen.findAllByTestId("card-actions");
    // The one with time left is on top, the late one below its own heading.
    expect(screen.getByText(/min \d\d s left/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Time to accept has passed (1)" })).toBeInTheDocument();
    await user.click(within(first).getByRole("button", { name: "Accept" }));
    expect(acceptChannelOrder).toHaveBeenCalledWith(901);
    await user.click(within(second).getByRole("button", { name: "Reject order" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Reject order" }));
    expect(rejectChannelOrder).toHaveBeenCalledWith(900, undefined);
    expect(updateOrderStatus).not.toHaveBeenCalled();
    expect(cancelOrder).not.toHaveBeenCalled();
  });

  it("a storefront order keeps Advance and Cancel", async () => {
    vi.mocked(getShop).mockResolvedValue({ productEditorMode: "advanced" } as never);
    vi.mocked(listOrders).mockResolvedValue({ data: [{ ...order, channel: "storefront" }], total: 1 } as never);
    renderPage();
    await waitFor(() => expect(screen.getByText("Sara Ahmed")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Cancel order" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Accept or reject" })).not.toBeInTheDocument();
  });
});

describe("OrdersPage: Udora orders on the board", () => {
  it("a pending Udora order managed in Udora offers no Accept, says so, and its tag names the Udora shop", async () => {
    vi.mocked(getShop).mockResolvedValue({ productEditorMode: "advanced" } as never);
    vi.mocked(listOrders).mockResolvedValue({
      data: [{ ...order, channel: "udora", source: "udora", udoraShop: { udoraShopId: 5, name: "Marina", managedInUdora: true } }],
      total: 1,
    } as never);
    renderPage();
    await waitFor(() => expect(screen.getByText("Sara Ahmed")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
    expect(screen.getByTestId("accept-in-udora")).toHaveTextContent("Managed in Udora");
    expect(screen.getByTestId("order-source-tag")).toHaveTextContent("Udora · Marina");
  });

  it("with write-back on for that shop, Accept is offered as for any order", async () => {
    vi.mocked(getShop).mockResolvedValue({ productEditorMode: "advanced" } as never);
    vi.mocked(listOrders).mockResolvedValue({
      data: [{ ...order, channel: "udora", source: "udora", udoraShop: { udoraShopId: 5, name: "Marina", managedInUdora: false } }],
      total: 1,
    } as never);
    renderPage();
    await waitFor(() => expect(screen.getByText("Sara Ahmed")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Accept" })).toBeInTheDocument();
    expect(screen.queryByTestId("accept-in-udora")).not.toBeInTheDocument();
  });
});

describe("OrdersPage: quick Cancel on a card", () => {
  it("opens the in-app cancel dialog (never window.confirm), with the Shopify option for a Shopify order", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    vi.mocked(getShop).mockResolvedValue({ productEditorMode: "advanced" } as never);
    vi.mocked(listOrders).mockResolvedValue({ data: [{ ...order, channel: "shopify" }], total: 1 } as never);
    vi.mocked(cancelOrder).mockResolvedValue({ ...order, status: "cancelled" } as never);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Cancel order" }));
    const dialog = await screen.findByRole("dialog", { name: "Cancel order #7?" });
    expect(dialog).toHaveTextContent("Sara Ahmed");
    expect(dialog).toHaveTextContent("Any decremented stock will be restored.");
    const box = screen.getByRole("checkbox", { name: "Also cancel in Shopify" }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(confirmSpy).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel order" }));
    await waitFor(() => expect(cancelOrder).toHaveBeenCalledWith(101, { alsoCancelInShopify: false }));
    confirmSpy.mockRestore();
  });

  it("shows the same dialog without the Shopify option for a website order", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    vi.mocked(getShop).mockResolvedValue({ productEditorMode: "advanced" } as never);
    vi.mocked(listOrders).mockResolvedValue({ data: [{ ...order, channel: "storefront" }], total: 1 } as never);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Cancel order" }));
    expect(await screen.findByRole("dialog", { name: "Cancel order #7?" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Also cancel in Shopify" })).toBeNull();
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});

describe("OrdersPage: unverified delivery address (F9)", () => {
  it("flags a board card whose address was typed without a map pin, and no other card", async () => {
    vi.mocked(getShop).mockResolvedValue({ productEditorMode: "advanced" } as never);
    vi.mocked(listOrders).mockResolvedValue({
      data: [
        { ...order, id: 101, customerName: "Sara Ahmed", addressUnverified: true },
        { ...order, id: 102, shopOrderNumber: 8, customerName: "Omar Ali", addressUnverified: false },
      ],
      total: 2,
    } as never);
    renderPage();
    await waitFor(() => expect(screen.getByText("Omar Ali")).toBeInTheDocument());
    expect(screen.getAllByText("Address not verified")).toHaveLength(1);
  });
});
