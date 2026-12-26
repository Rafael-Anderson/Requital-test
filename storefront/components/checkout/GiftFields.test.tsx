import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/cart", () => ({
  useCart: () => ({ items: [{ productId: 1, name: "Red roses", price: 50, quantity: 2, thumbnail: "https://x.test/r.jpg" }], subtotal: 100, note: "", clear: vi.fn() }),
}));
const auth = vi.hoisted(() => ({ customer: null as null | Record<string, unknown> }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ customer: auth.customer }) }));
const api = vi.hoisted(() => ({ createOrder: vi.fn(), quote: vi.fn(), people: vi.fn() }));
vi.mock("@/lib/api", () => ({
  HttpError: class extends Error {},
  resolveImageUrl: (u: string | null) => u,
  captureAbandonedCart: vi.fn().mockResolvedValue(undefined),
  createOrder: api.createOrder,
  listMyAddresses: vi.fn().mockResolvedValue([]),
  listMyRecipients: api.people,
  quoteDelivery: api.quote,
}));
vi.mock("@/components/MapPicker", () => ({ default: () => null }));
vi.mock("./DeliveryDateCalendar", () => ({ default: () => null }));
vi.mock("@/components/PromoCodeField", () => ({ default: () => null }));
vi.mock("@/components/GiftCardCodeField", () => ({ default: () => null }));
vi.mock("@/components/StoreCreditField", () => ({ default: () => null }));
const over = vi.hoisted(() => ({ shop: {} as Record<string, unknown> }));
vi.mock("@/lib/shop-context", () => ({
  useShop: () => ({
    shopSlug: "s", shopBasePath: "/s", regions: [{ id: 1, nameEn: "Dubai" }], regionLabel: "Emirate",
    shop: {
      currency: "AED", timezone: "Asia/Dubai", taxRate: "0", giftOptions: true, cardProcessor: "stripe", cardProcessorEnabled: true, deliveryPaymentCardOnline: true,
      deliveryPaymentCashOnDelivery: true, enabledPaymentProviders: [], deliveryHours: null, pickupHours: null,
      deliveryTimeSlotGapMinutes: 60, pickupTimeSlotGapMinutes: 60, allowSameDayOrders: true, allowNextDayOrders: true, ...over.shop,
    },
    outlets: [{ id: 1, name: "Main", area: null, phone: null, deliveryEnabled: true, pickupEnabled: false, isOpen: true }],
  }),
}));

import { useCheckoutForm } from "@/lib/useCheckoutForm";
import { readGiftFor, rememberGiftFor } from "@/lib/gift";
import CheckoutLayout from "./CheckoutLayout";

const Page = () => <CheckoutLayout {...useCheckoutForm()} />;
const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const GIFT = "Someone else, as a gift";
const sara = { id: 7, name: "Sara", phone: "0501112222", address: "Villa 3", regionId: 1, regionName: "Dubai", area: "Jumeirah", latitude: null, longitude: null, hasOrder: false, occasions: [] };

async function place() {
  type("Name", "Omar");
  type("Phone", "0509998888");
  if (!(screen.getByLabelText("Full address") as HTMLTextAreaElement).value) type("Full address", "Villa 1");
  if (!(screen.getByLabelText("Emirate") as HTMLSelectElement).value) type("Emirate", "1");
  const button = screen.getByRole("button", { name: "Place order" });
  await waitFor(() => expect(button).toBeEnabled(), { timeout: 3000 });
  fireEvent.click(button);
  await waitFor(() => expect(api.createOrder).toHaveBeenCalled());
  return api.createOrder.mock.calls[0][1];
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  auth.customer = null;
  over.shop = {};
  api.people.mockResolvedValue({ recipients: [sara], reminders: null });
  api.quote.mockResolvedValue({ status: "free", reason: null, subtotal: "100", discountAmount: "0", taxAmount: "0", deliveryFee: "0", total: "100" });
  api.createOrder.mockResolvedValue({ order: { id: 1, total: "100", currency: "AED", trackingToken: "t" } });
});
afterEach(cleanup);

describe("gift options at checkout", () => {
  it("are nowhere while the shop has them off", async () => {
    over.shop = { giftOptions: false };
    auth.customer = { name: "Omar", phone: "0509998888" };
    render(<Page />);
    expect(screen.queryByLabelText(GIFT)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Receiver is someone else")).toBeInTheDocument();
    type("Gift message (optional)", "Hello");
    const sent = await place();
    expect(sent.receiverMessage).toBe("Hello");
    expect(sent).not.toHaveProperty("isGift");
    expect(api.people).not.toHaveBeenCalled();
  });

  it("asks who it is for, hides prices by default and then takes no payment at the door", async () => {
    render(<Page />);
    expect(screen.getByRole("button", { name: "Cash on delivery" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Receiver is someone else")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Me")).toBeChecked();
    expect(screen.queryByLabelText("Receiver name")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(GIFT));
    expect(screen.queryByRole("button", { name: "Cash on delivery" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Save this person/)).not.toBeInTheDocument();
    type("Receiver name", "Sara");
    type("Receiver phone", "0501112222");
    type("Card message (optional)", "Happy birthday");
    fireEvent.click(screen.getByRole("checkbox", { name: /Don't tell them/ }));
    expect(await place()).toMatchObject({
      isGift: true, giftHidePrices: true, giftHideSender: true, receiverName: "Sara", receiverPhone: "0501112222",
      receiverMessage: "Happy birthday", paymentMethod: "card_online",
    });
  });

  it("is paid online even when prices may be seen, and gives the door back for oneself", () => {
    render(<Page />);
    fireEvent.click(screen.getByLabelText(GIFT));
    fireEvent.click(screen.getByRole("checkbox", { name: /Don't show prices/ }));
    expect(screen.queryByRole("button", { name: "Cash on delivery" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Me"));
    expect(screen.getByRole("button", { name: "Cash on delivery" })).toBeInTheDocument();
  });

  it("promises nothing in a shop that is only paid at the door, and says who pays", async () => {
    over.shop = { deliveryPaymentCardOnline: false };
    render(<Page />);
    fireEvent.click(screen.getByLabelText(GIFT));
    expect(screen.queryByRole("checkbox", { name: /Don't show prices/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /Don't tell them/ })).not.toBeInTheDocument();
    expect(screen.getByText("The person receiving it will be asked to pay.")).toBeInTheDocument();
    type("Receiver name", "Sara");
    type("Receiver phone", "0501112222");
    expect(await place()).toMatchObject({ isGift: true, giftHidePrices: false, giftHideSender: false, paymentMethod: "cash_on_delivery" });
  });

  it("fills in a saved person, and forgets the link when the name is changed", async () => {
    auth.customer = { name: "Omar", phone: "0509998888" };
    render(<Page />);
    fireEvent.click(screen.getByLabelText(GIFT));
    fireEvent.change(await screen.findByLabelText("Someone you saved"), { target: { value: "7" } });
    expect(screen.getByLabelText("Receiver name")).toHaveValue("Sara");
    expect(screen.getByLabelText("Full address")).toHaveValue("Villa 3");
    expect(screen.queryByText(/Save this person/)).not.toBeInTheDocument();
    type("Receiver name", "Mona");
    fireEvent.click(screen.getByRole("checkbox", { name: /Save this person/ }));
    const sent = await place();
    expect(sent).toMatchObject({ receiverName: "Mona", saveRecipient: true });
    expect(sent.recipientId).toBeUndefined();
  });

  it("starts with the person picked on the recipients page", async () => {
    auth.customer = { name: "Omar", phone: "0509998888" };
    rememberGiftFor("s", 7);
    render(<Page />);
    await waitFor(() => expect(screen.getByLabelText(GIFT)).toBeChecked());
    expect(await place()).toMatchObject({ isGift: true, recipientId: 7, receiverName: "Sara", customerAddress: "Villa 3", regionId: 1 });
    await waitFor(() => expect(readGiftFor("s")).toBeNull());
  });
});
