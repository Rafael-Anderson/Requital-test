import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import NewOrderBanner from "./NewOrderBanner";
import { useAuth } from "@/lib/auth-context";
import { listOrders } from "@/lib/api";
import { ORDERS_CHANGED } from "@/lib/order-view";
import { playOrderSound } from "@/lib/notification-sound";
import type { AuthUser, Order } from "@/lib/types";

vi.mock("@/lib/auth-context", () => ({
  useAuth: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  listOrders: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/",
}));

// diffNewOrderIds is kept real (it's the pure dedup logic under test
// elsewhere in notification-sound.test.ts) — only playOrderSound is
// mocked, since it touches a real Audio element jsdom doesn't implement.
vi.mock("@/lib/notification-sound", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/notification-sound")>();
  return { ...actual, playOrderSound: vi.fn() };
});

// shopOrderNumber is deliberately NOT equal to id: the banner renders the
// merchant's own per-shop number (migration 20260923130000) while `id` stays the
// identity used for polling and links, and a test where the two were equal could
// not tell the two apart if someone reverted the component to `order.id`.
function mockOrder(
  id: number,
  customerName = "Test Customer",
  shopOrderNumber = id + 100,
): Order {
  return { id, shopOrderNumber, customerName } as unknown as Order;
}

function mockUser(role: AuthUser["role"]): AuthUser {
  return {
    id: 1,
    shopId: 1,
    outletId: null,
    name: "Test",
    email: "test@test.com",
    role,
    emailVerified: true,
    createdAt: new Date().toISOString(),
  };
}

describe("NewOrderBanner count", () => {
  it("asks only for orders that can still be accepted, and counts again the moment one is", async () => {
    vi.mocked(useAuth).mockReturnValue({ user: mockUser("admin") } as never);
    vi.mocked(listOrders).mockResolvedValue({ data: [mockOrder(1), mockOrder(2)], total: 2 } as never);
    render(<NewOrderBanner />);
    expect(await screen.findByText(/2 new orders waiting/)).toBeInTheDocument();
    expect(vi.mocked(listOrders).mock.calls[0][0]).toMatchObject({ status: "pending", acceptable: true });
    vi.mocked(listOrders).mockResolvedValue({ data: [mockOrder(2)], total: 1 } as never);
    window.dispatchEvent(new Event(ORDERS_CHANGED));
    expect(await screen.findByText(/1 new order waiting/)).toBeInTheDocument();
  });
});

describe("NewOrderBanner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders nothing before the user loads", () => {
    vi.mocked(useAuth).mockReturnValue({ user: null } as ReturnType<typeof useAuth>);
    const { container } = render(<NewOrderBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing for a viewer role even with pending orders", async () => {
    vi.mocked(useAuth).mockReturnValue({ user: mockUser("viewer") } as ReturnType<typeof useAuth>);
    vi.mocked(listOrders).mockResolvedValue({ data: [], page: 1, pageSize: 1, total: 3 });
    const { container } = render(<NewOrderBanner />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(container).toBeEmptyDOMElement();
    expect(listOrders).not.toHaveBeenCalled();
  });

  it("renders nothing when there are no pending orders", async () => {
    vi.mocked(useAuth).mockReturnValue({ user: mockUser("admin") } as ReturnType<typeof useAuth>);
    vi.mocked(listOrders).mockResolvedValue({ data: [], page: 1, pageSize: 1, total: 0 });
    const { container } = render(<NewOrderBanner />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(listOrders).toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the pending count and a link to Orders for an admin", async () => {
    vi.mocked(useAuth).mockReturnValue({ user: mockUser("admin") } as ReturnType<typeof useAuth>);
    vi.mocked(listOrders).mockResolvedValue({ data: [], page: 1, pageSize: 1, total: 2 });
    render(<NewOrderBanner />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText(/2 new orders waiting to be accepted/)).toBeInTheDocument();
    expect(screen.getByText("View orders")).toBeInTheDocument();
  });

  it("uses singular phrasing for exactly one pending order", async () => {
    vi.mocked(useAuth).mockReturnValue({ user: mockUser("branch") } as ReturnType<typeof useAuth>);
    vi.mocked(listOrders).mockResolvedValue({ data: [], page: 1, pageSize: 1, total: 1 });
    render(<NewOrderBanner />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText(/1 new order waiting to be accepted/)).toBeInTheDocument();
  });

  it("polls again after the interval elapses", async () => {
    vi.mocked(useAuth).mockReturnValue({ user: mockUser("order_manager") } as ReturnType<typeof useAuth>);
    vi.mocked(listOrders).mockResolvedValue({ data: [], page: 1, pageSize: 1, total: 1 });
    render(<NewOrderBanner />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(listOrders).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(listOrders).toHaveBeenCalledTimes(2);
  });

  it("does not play a sound or show a persistent notification for orders that already existed on the first poll", async () => {
    vi.mocked(useAuth).mockReturnValue({ user: mockUser("admin") } as ReturnType<typeof useAuth>);
    vi.mocked(listOrders).mockResolvedValue({
      data: [mockOrder(1)],
      page: 1,
      pageSize: 50,
      total: 1,
    });
    render(<NewOrderBanner />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(playOrderSound).not.toHaveBeenCalled();
    expect(screen.queryByText(/new order received/i)).not.toBeInTheDocument();
  });

  it("plays a sound and shows a persistent notification for an order that arrives after the first poll", async () => {
    vi.mocked(useAuth).mockReturnValue({ user: mockUser("admin") } as ReturnType<typeof useAuth>);
    vi.mocked(listOrders)
      .mockResolvedValueOnce({ data: [mockOrder(1)], page: 1, pageSize: 50, total: 1 })
      .mockResolvedValue({
        data: [mockOrder(1), mockOrder(2, "New Customer")],
        page: 1,
        pageSize: 50,
        total: 2,
      });
    render(<NewOrderBanner />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0); // seeds order #1, no sound
    });
    expect(playOrderSound).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000); // order #2 arrives
    });
    expect(playOrderSound).toHaveBeenCalledTimes(1);
    expect(screen.getByText("New order received")).toBeInTheDocument();
    // Order id 2 renders as its per-shop number 102, not as "#2".
    expect(screen.getByText("Order #102")).toBeInTheDocument();
    expect(screen.queryByText("Order #2")).not.toBeInTheDocument();
    // Once in the desktop pop-up, once in the phone's one-line alert.
    expect(screen.getAllByText("New Customer")).toHaveLength(2);
    expect(screen.getByRole("status")).toHaveTextContent("New order #102");
    // id 1 (per-shop #101) was pre-existing and never flagged.
    expect(screen.queryByText("Order #101")).not.toBeInTheDocument();
  });

  it("rings once for an order paid online, without calling it waiting", async () => {
    vi.mocked(useAuth).mockReturnValue({ user: mockUser("admin") } as ReturnType<typeof useAuth>);
    vi.mocked(listOrders)
      .mockResolvedValueOnce({ data: [], page: 1, pageSize: 50, total: 0, justPaid: [mockOrder(1)] })
      .mockResolvedValue({ data: [], page: 1, pageSize: 50, total: 0, justPaid: [mockOrder(1), mockOrder(2, "Paid Online")] });
    render(<NewOrderBanner />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(playOrderSound).not.toHaveBeenCalled();
    await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
    await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
    expect(playOrderSound).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Order #102")).toBeInTheDocument();
    expect(screen.queryByText(/waiting to be accepted/)).not.toBeInTheDocument();
  });

  it("dismissing a new-order notification removes only that one", async () => {
    vi.mocked(useAuth).mockReturnValue({ user: mockUser("admin") } as ReturnType<typeof useAuth>);
    vi.mocked(listOrders)
      .mockResolvedValueOnce({ data: [], page: 1, pageSize: 50, total: 0 })
      .mockResolvedValue({
        data: [mockOrder(1), mockOrder(2)],
        page: 1,
        pageSize: 50,
        total: 2,
      });
    render(<NewOrderBanner />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(screen.getByText("2 new orders received")).toBeInTheDocument();

    const dismissButtons = screen.getAllByLabelText("Dismiss");
    act(() => {
      dismissButtons[0].click();
    });

    expect(screen.getByText("New order received")).toBeInTheDocument(); // singular now, one left
  });
});
