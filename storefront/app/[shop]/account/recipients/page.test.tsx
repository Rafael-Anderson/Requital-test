import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), gift: null as string | null }));
vi.mock("next/navigation", () => ({
  useRouter: () => nav,
  useSearchParams: () => ({ get: () => nav.gift }),
}));
const me = vi.hoisted(() => ({ customer: null as null | Record<string, unknown>, addItem: vi.fn() }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ customer: me.customer, loading: false }) }));
vi.mock("@/lib/cart", () => ({ useCart: () => ({ addItem: me.addItem }) }));
vi.mock("@/lib/shop-context", () => ({ useShop: () => ({ shopSlug: "s", shopBasePath: "/s", shop: { giftOptions: true }, autoDiscounts: [], regions: [] }) }));
vi.mock("@/components/MapPicker", () => ({ default: () => null }));
const api = vi.hoisted(() => ({
  listMyRecipients: vi.fn(), saveMyRecipient: vi.fn(), deleteMyRecipient: vi.fn(), getLastGiftOrder: vi.fn(), requestEmailVerification: vi.fn(),
}));
vi.mock("@/lib/api", () => api);

import { readGiftFor } from "@/lib/gift";
import RecipientsPage from "./page";

const wording = "Email me before this date.";
const person = (over = {}) => ({
  id: 7, name: "Sara", phone: "0501112222", address: "Villa 3", regionId: null, regionName: "Dubai", area: null, latitude: null, longitude: null, hasOrder: true,
  occasions: [{ id: 1, name: "Birthday", month: 2, day: 14, remind: true, remindDaysBefore: 7 }], ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  nav.gift = null;
  me.customer = { name: "Omar", email: "o@x.test", emailVerified: true };
  api.listMyRecipients.mockResolvedValue({ recipients: [person(), person({ id: 8, name: "Mona", hasOrder: false, occasions: [] })], reminders: { wording } });
  api.saveMyRecipient.mockResolvedValue({});
  api.deleteMyRecipient.mockResolvedValue({ deleted: true });
});
afterEach(cleanup);

describe("saved recipients", () => {
  it("sends a signed-out visitor to sign in and back to the same person", () => {
    me.customer = null;
    nav.gift = "7";
    render(<RecipientsPage />);
    expect(nav.replace).toHaveBeenCalledWith("/s/account/login?next=%2Faccount%2Frecipients%3Fgift%3D7");
    expect(api.listMyRecipients).not.toHaveBeenCalled();
  });

  it("puts the person from the email first, and orders the same again", async () => {
    nav.gift = "8";
    api.getLastGiftOrder.mockResolvedValue({
      outletId: 3, items: [{ productId: 1, variantId: null, quantity: 2 }],
      products: [{ id: 1, name: "Roses", price: "50", thumbnail: "", collections: [], stockQuantity: null, hasVariants: false, variants: [], isGiftCard: false }],
    });
    render(<RecipientsPage />);
    await screen.findByText("Sara");
    expect(screen.getAllByTestId(/^recipient-/)[0]).toHaveTextContent("Mona");
    expect(within(screen.getByTestId("recipient-7")).getByText(/14 February/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Order again" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/s/cart"));
    expect(me.addItem).toHaveBeenCalledWith(expect.objectContaining({ productId: 1, price: 50 }), 2, 3);
    expect(readGiftFor("s")).toBe(7);
    fireEvent.click(screen.getByRole("button", { name: "Choose a gift" }));
    expect(readGiftFor("s")).toBe(8);
  });

  it("says so when nothing of the last order can be bought", async () => {
    api.getLastGiftOrder.mockResolvedValue({ outletId: 3, items: [{ productId: 1, variantId: null, quantity: 2 }], products: [] });
    render(<RecipientsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Order again" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not available now");
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("adds someone with a date; a reminder is never ticked beforehand", async () => {
    render(<RecipientsPage />);
    await screen.findByText("Sara");
    fireEvent.click(screen.getByRole("button", { name: "Add someone" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Huda" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "0503334444" } });
    fireEvent.click(screen.getByRole("button", { name: "Add a date" }));
    fireEvent.change(screen.getByLabelText("What is it?"), { target: { value: "Birthday" } });
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "31" } });
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2" } });
    expect(screen.getByLabelText("Day")).toHaveValue("29"); // February has no 31st
    const box = screen.getByRole("checkbox", { name: wording });
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.saveMyRecipient).toHaveBeenCalled());
    expect(api.saveMyRecipient.mock.calls[0]).toEqual(["s", null, expect.objectContaining({
      name: "Huda", occasions: [{ name: "Birthday", month: 2, day: 29, remind: true, remindDaysBefore: 7 }],
    })]);
  });

  it("asks before deleting", async () => {
    render(<RecipientsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete Sara" }));
    expect(api.deleteMyRecipient).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.deleteMyRecipient).toHaveBeenCalledWith("s", 7));
  });

  it("asks to confirm the email before reminders can arrive", async () => {
    me.customer = { name: "Omar", email: "o@x.test", emailVerified: false };
    api.requestEmailVerification.mockResolvedValue({});
    render(<RecipientsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Send me the link" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Check your inbox");
  });
});
