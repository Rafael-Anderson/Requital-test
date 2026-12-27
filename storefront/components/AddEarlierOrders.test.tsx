import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import AddEarlierOrders from "./AddEarlierOrders";
import { addOrderByCode, requestOrdersLink } from "@/lib/api";
import { addRecentOrder, rememberRecentOrder } from "@/lib/recent-order";

vi.mock("@/lib/api", () => ({ addOrderByCode: vi.fn(), requestOrdersLink: vi.fn() }));
vi.mock("@/lib/shop-context", () => ({ useShop: () => ({ shopSlug: "s" }) }));

const CODE = "0123456789ABCDEF0123456789ABCDEF";
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
});

it("adds an order from its code or from the pasted link, and reloads the history", async () => {
  vi.mocked(addOrderByCode).mockResolvedValue({ added: 1 });
  const onAdded = vi.fn();
  render(<AddEarlierOrders onAdded={onAdded} />);
  fireEvent.change(screen.getByLabelText("With the tracking code"), { target: { value: ` https://shop.example/orders/${CODE} ` } });
  fireEvent.click(screen.getByText("Add order"));
  await screen.findByText("Added to your orders.");
  expect(addOrderByCode).toHaveBeenCalledWith("s", CODE);
  expect(onAdded).toHaveBeenCalledTimes(1);
});

it("says the same thing whether or not the address has orders", async () => {
  vi.mocked(requestOrdersLink).mockResolvedValue({ success: true });
  render(<AddEarlierOrders onAdded={() => {}} />);
  fireEvent.change(screen.getByLabelText("With the email on the order"), { target: { value: "a@b.com" } });
  fireEvent.click(screen.getByText("Send me a link"));
  await screen.findByText(/If orders were placed with this email/);
});

it("keeps the order just placed for this tab only, and tries it once", async () => {
  vi.mocked(addOrderByCode).mockRejectedValue(new Error("not yours"));
  rememberRecentOrder("s", "short");
  await addRecentOrder("s");
  expect(addOrderByCode).not.toHaveBeenCalled();
  rememberRecentOrder("s", CODE);
  await addRecentOrder("s");
  await addRecentOrder("s");
  await waitFor(() => expect(addOrderByCode).toHaveBeenCalledTimes(1));
});
