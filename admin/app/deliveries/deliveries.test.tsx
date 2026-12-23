import { Suspense } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RiderOffer, RiderOrder } from "@/lib/rider";

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav, usePathname: () => "/deliveries" }));
vi.mock("@/components/rider/RouteMap", () => ({ useRouteMap: () => ({ box: { current: null }, state: "none" }) }));
const rider = vi.hoisted(() => ({
  me: vi.fn(), orders: vi.fn(), offers: vi.fn(), accept: vi.fn(), decline: vi.fn(), pickup: vi.fn(), photo: vi.fn(),
  deliver: vi.fn(), fail: vi.fn(), handBack: vi.fn(), sendCode: vi.fn(), setOnline: vi.fn(), pushOn: vi.fn(), pushOff: vi.fn(),
}));
vi.mock("@/lib/api", async (real) => ({ ...(await real<typeof import("@/lib/api")>()), rider }));
vi.mock("@/lib/useShopCurrency", () => ({ useShopCurrency: () => "AED" }));

import { ApiError } from "@/lib/api";
import { ToastProvider } from "@/components/ui/Toast";
import DeliveriesLayout from "./layout";
import TodayPage from "./page";
import DeliveryPage from "./orders/[id]/page";

const order = (over: Partial<RiderOrder> = {}): RiderOrder => ({
  id: 7, orderNumber: 1042, contactName: "Noura Test", contactPhone: "+971500000001", contactIsReceiver: false, customerName: "Noura Test",
  address: "12 Example Street, Marina", street: "12 Example Street", areaName: "Marina", deliveryNotes: null, items: ["1 x White roses"],
  deliverable: true, orderCancelled: false, cod: null, proof: { hasPhoto: false, codActive: false, codSendsLeft: 3 }, pickedUp: true,
  canHandBack: false, proofRequirement: "none", latestAt: null, distanceKm: null, pin: null, branch: { name: "Main Branch", pin: null }, ...over,
});
const offer = (over: Partial<RiderOffer> = {}): RiderOffer => ({
  id: 5, area: "Marina", areaPin: null, branch: { name: "Main Branch", pin: null }, distanceKm: 6.2, items: 1, itemName: "White roses",
  cash: { amount: "240.00", currency: "AED" }, latestAt: null, secondsLeft: 48, acceptSeconds: 60, reasonRequired: false, ...over,
} as RiderOffer);
const me = { name: "Test Rider", isOnline: true, outlets: [{ id: 1, name: "Main Branch" }], areas: [], deliveredToday: 2, toDo: 1, cashHeld: [], timezone: "Asia/Dubai", pushKey: null };

function answer(orders: RiderOrder[], offers: RiderOffer[] = []) {
  rider.me.mockResolvedValue(me);
  rider.orders.mockResolvedValue(orders);
  rider.offers.mockResolvedValue({ isOnline: true, offers, stopIds: orders.map((o) => o.id) });
}
async function open(page: React.ReactNode) {
  await act(async () => {
    render(
      <ToastProvider>
        <Suspense>
          <DeliveriesLayout>{page}</DeliveriesLayout>
        </Suspense>
      </ToastProvider>,
    );
  });
}
const delivery = () => <DeliveryPage params={Promise.resolve({ id: "7" })} />;
const button = (name: string | RegExp) => screen.findByRole("button", { name });

beforeEach(() => vi.resetAllMocks());

describe("a new order", () => {
  it("fills the screen without the customer, and accepting opens the delivery", async () => {
    answer([], [offer()]);
    rider.accept.mockResolvedValue({ stopId: 7 });
    await open(<TodayPage />);
    const dialog = await screen.findByRole("dialog", { name: "New order, Marina" });
    expect(dialog).toHaveTextContent("6.2 km from Main Branch");
    expect(dialog).toHaveTextContent("You see the customer's details after you accept");
    await userEvent.click(await button("Accept"));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/deliveries/orders/7"));
    expect(rider.accept).toHaveBeenCalledTimes(1);
  });

  it("says Already taken when somebody was faster", async () => {
    answer([], [offer()]);
    rider.accept.mockRejectedValue(new ApiError("Already taken", 409, "taken"));
    await open(<TodayPage />);
    await userEvent.click(await button("Accept"));
    expect(await screen.findByRole("alertdialog", { name: "Already taken" })).toBeInTheDocument();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("asks for a reason before declining when the shop wants one", async () => {
    answer([], [offer({ reasonRequired: true })]);
    rider.decline.mockResolvedValue({});
    await open(<TodayPage />);
    await userEvent.click(await button("Decline"));
    expect(rider.decline).not.toHaveBeenCalled();
    await userEvent.click(screen.getAllByRole("radio")[0]);
    await userEvent.click(screen.getAllByRole("button", { name: "Decline" }).at(-1)!);
    await waitFor(() => expect(rider.decline).toHaveBeenCalledWith(5, expect.any(String)));
  });
});

describe("a delivery", () => {
  it("starts with picking it up; delivered is not offered yet", async () => {
    answer([order({ pickedUp: false, canHandBack: true })]);
    rider.pickup.mockResolvedValue({});
    await open(delivery());
    expect(screen.queryByText("Mark as delivered")).not.toBeInTheDocument();
    expect(await button("Give it back to the shop")).toBeInTheDocument();
    await userEvent.click(await button("I have picked it up"));
    expect(rider.pickup).toHaveBeenCalledWith(7);
  });

  it("does not finish without the proof the shop wants", async () => {
    answer([order({ proofRequirement: "photo" })]);
    await open(delivery());
    await userEvent.click(await button("Mark as delivered"));
    expect(screen.getByRole("alert")).toHaveTextContent("Take a delivery photo first");
    expect(rider.deliver).not.toHaveBeenCalled();
  });

  it("sends the exact cash with one tap", async () => {
    answer([order({ cod: { amount: "240.00", currency: "AED", alreadyCollected: false } })]);
    rider.deliver.mockResolvedValue({});
    await open(delivery());
    await userEvent.click(await button("Mark as delivered"));
    expect(rider.deliver).not.toHaveBeenCalled();
    await userEvent.click(await button("Yes, all of it"));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/deliveries"));
    expect(rider.deliver).toHaveBeenCalledWith(7, { cashCollected: "240.00" });
  });

  it("sends a different amount only when it was typed", async () => {
    answer([order({ cod: { amount: "12.500", currency: "KWD", alreadyCollected: false } })]);
    rider.deliver.mockResolvedValue({});
    await open(delivery());
    await userEvent.click(await button("Mark as delivered"));
    await userEvent.click(await button("A different amount"));
    expect(await button("Save and finish")).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox"), "10,250");
    await userEvent.click(await button("Save and finish"));
    await waitFor(() => expect(rider.deliver).toHaveBeenCalledWith(7, { cashCollected: "10.250" }));
  });

  it("uses the customer's code, and drops it when it was wrong", async () => {
    answer([order({ proofRequirement: "otp" })]);
    rider.sendCode.mockResolvedValue({ sent: { email: true, whatsapp: false }, expiresInMinutes: 10 });
    rider.deliver.mockRejectedValue(new ApiError("That code is not right", 400, "invalid_code"));
    await open(delivery());
    await userEvent.click(await button("Use the customer's code"));
    await userEvent.click(await button("Send the code"));
    await userEvent.type(await screen.findByLabelText("Code from the customer"), "123456");
    await userEvent.click(await button("Use this code"));
    await userEvent.click(await button("Mark as delivered"));
    await waitFor(() => expect(rider.deliver).toHaveBeenCalledWith(7, { code: "123456" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That code is not right");
    expect(await button("Use the customer's code")).toBeInTheDocument();
  });

  it("needs a reason for a delivery that failed", async () => {
    answer([order()]);
    rider.fail.mockResolvedValue({});
    await open(delivery());
    await userEvent.click(await button("Could not deliver"));
    await userEvent.click(screen.getAllByRole("radio")[0]);
    await userEvent.click(screen.getAllByRole("button", { name: "Could not deliver" }).at(-1)!);
    await waitFor(() => expect(rider.fail).toHaveBeenCalledWith(7, expect.any(String)));
  });

  it("stops at a cancelled order, and shows nothing of a closed one", async () => {
    answer([order({ orderCancelled: true })]);
    await open(delivery());
    expect(await screen.findByRole("alert")).toHaveTextContent("Do not hand it over");
    expect(screen.queryByText("Mark as delivered")).not.toBeInTheDocument();
  });

  it("says a delivery that is gone is closed", async () => {
    answer([]);
    await open(delivery());
    expect(await screen.findByText("This delivery is closed")).toBeInTheDocument();
  });
});

describe("with no connection", () => {
  it("says so instead of showing an empty list", async () => {
    for (const f of [rider.me, rider.orders, rider.offers]) f.mockRejectedValue(new TypeError("Failed to fetch"));
    await open(<TodayPage />);
    expect((await screen.findAllByText(/No connection/)).length).toBeGreaterThan(0);
  });
});
