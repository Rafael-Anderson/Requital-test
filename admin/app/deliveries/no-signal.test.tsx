import { Suspense } from "react";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RiderOffer, RiderOrder } from "@/lib/rider";

// The rider in the phone app, with and without a signal.
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), path: "/deliveries" }));
vi.mock("next/navigation", () => ({ useRouter: () => nav, usePathname: () => nav.path }));
vi.mock("@/components/rider/RouteMap", () => ({ useRouteMap: () => ({ box: { current: null }, state: "none" }) }));
const PERSON = vi.hoisted(() => ({ id: 9, name: "Test Rider", role: "rider" }));
const rider = vi.hoisted(() => ({
  me: vi.fn(), orders: vi.fn(), offers: vi.fn(), accept: vi.fn(), pickup: vi.fn(), photo: vi.fn(), deliver: vi.fn(), fail: vi.fn(),
  locationOn: vi.fn(), locationOff: vi.fn(),
}));
const alerts = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api", async (real) => ({ ...(await real<typeof import("@/lib/api")>()), rider, alerts }));
vi.mock("@/lib/useShopCurrency", () => ({ useShopCurrency: () => "AED" }));
vi.mock("@/lib/auth-context", () => ({ useUserId: () => 9, usePerson: () => PERSON, useAuth: () => ({ user: { id: 9, name: "Test Rider", role: "rider" }, logout: vi.fn() }) }));

import { ApiError } from "@/lib/api";
import { fakeIndexedDb } from "@/lib/idb-test";
import { inTheApp, notInTheApp } from "@/lib/native-test";
import { ToastProvider } from "@/components/ui/Toast";
import DeliveriesLayout from "./layout";

const order = (over: Partial<RiderOrder> = {}): RiderOrder => ({
  id: 7, orderNumber: 1042, contactName: "Noura Test", contactPhone: "+971500000001", contactIsReceiver: false, customerName: "Noura Test",
  address: "12 Example Street, Marina", street: "12 Example Street", areaName: "Marina", deliveryNotes: null, items: ["1 x White roses"],
  deliverable: true, orderCancelled: false, cod: null, proof: { hasPhoto: false, codActive: false, codSendsLeft: 3 }, pickedUp: true,
  canHandBack: false, proofRequirement: "none", latestAt: null, distanceKm: null, pin: null, branch: { name: "Main Branch", pin: null }, ...over,
});
const offer = { id: 5, area: "Marina", areaPin: null, branch: { name: "Main Branch", pin: null }, distanceKm: 6.2, items: 1, itemName: "White roses", cash: null, latestAt: null, secondsLeft: 48, acceptSeconds: 60, reasonRequired: false } as unknown as RiderOffer;
const me = { name: "Test Rider", isOnline: true, outlets: [{ id: 1, name: "Main Branch" }], areas: [], deliveredToday: 2, toDo: 1, cashHeld: [], timezone: "Asia/Dubai", pushKey: null };

const noSignal = () => new TypeError("Failed to fetch");
let phone: ReturnType<typeof inTheApp>;
let saved: ReturnType<typeof fakeIndexedDb>;

function answer(orders: RiderOrder[], offers: RiderOffer[] = []) {
  rider.me.mockResolvedValue(me);
  rider.orders.mockResolvedValue(orders);
  rider.offers.mockResolvedValue({ isOnline: true, offers, stopIds: orders.map((o) => o.id) });
}
async function open(path: string) {
  nav.path = path;
  await act(async () => {
    render(
      <ToastProvider>
        <Suspense>
          <DeliveriesLayout>{null}</DeliveriesLayout>
        </Suspense>
      </ToastProvider>,
    );
  });
}
const button = (name: string | RegExp) => screen.findByRole("button", { name });
// The signal is back: the phone says so.
const back = () => act(async () => void window.dispatchEvent(new Event("online")));

beforeEach(() => {
  vi.resetAllMocks();
  phone = inTheApp("1.1.0");
  phone.answer("RequitalShell.trackState", { permission: "ask", gps: true, on: false });
  saved = fakeIndexedDb();
  localStorage.setItem("requital_share_place", "no");
  alerts.get.mockRejectedValue(noSignal());
});
afterEach(() => {
  cleanup();
  notInTheApp();
  localStorage.clear();
});

describe("the app opened with no signal", () => {
  const nothing = () => [rider.me, rider.orders, rider.offers].forEach((f) => f.mockRejectedValue(noSignal()));
  const last = (userId: number) => ({ data: JSON.stringify({ at: Date.now() - 600_000, user: { id: userId }, me, orders: [order()] }) });

  it("shows the deliveries as last saved, says so, and lets the rider carry on", async () => {
    nothing();
    phone.answer("RequitalShell.riderKept", last(9));
    rider.deliver.mockRejectedValue(noSignal());
    await open("/deliveries");
    expect(await screen.findByText(/No connection\. Deliveries as saved .*You can carry on with them/)).toBeInTheDocument();
    expect(screen.getByText("No new orders without a signal")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("link", { name: /1042/ }));
    expect(window.location.pathname).toBe("/deliveries/orders/7");

    answer([]);
    await back();
    await waitFor(() => expect(screen.queryByText(/as saved/)).toBeNull());
  });

  it("never shows what another person left on this phone", async () => {
    nothing();
    phone.answer("RequitalShell.riderKept", last(10));
    await open("/deliveries");
    expect((await screen.findAllByText("No connection")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /1042/ })).toBeNull();
  });
});

describe("a rider with no signal", () => {
  it("keeps every step in order and sends each once", async () => {
    answer([order({ pickedUp: false, proofRequirement: "none", cod: { amount: "240.00", currency: "AED", alreadyCollected: false } })]);
    rider.pickup.mockRejectedValue(noSignal());
    rider.deliver.mockRejectedValue(noSignal());
    await open("/deliveries/orders/7");
    const user = userEvent.setup();
    await user.click(await button("I have picked it up"));
    expect(await screen.findByText(/does not have your last step yet/)).toBeInTheDocument();
    await user.click(await button("Mark as delivered"));
    await user.click(await button("Yes, all of it"));
    expect(await screen.findByText(/Delivered\. The shop does not have your last 2 steps/)).toBeInTheDocument();
    expect(saved.steps.size).toBe(2);
    expect(rider.deliver).not.toHaveBeenCalled();

    rider.pickup.mockClear();
    rider.pickup.mockResolvedValue({ pickedUp: true });
    rider.deliver.mockResolvedValue({});
    answer([]);
    await back();
    await waitFor(() => expect(saved.steps.size).toBe(0));
    expect(rider.pickup).toHaveBeenCalledTimes(1);
    expect(rider.deliver).toHaveBeenCalledTimes(1);
    expect(rider.deliver).toHaveBeenCalledWith(7, { cashCollected: "240.00", agoSeconds: expect.any(Number) });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("says plainly when the order changed meanwhile, with the cash, and sends nothing more", async () => {
    answer([order({ pickedUp: false, cod: { amount: "240.00", currency: "AED", alreadyCollected: false } })]);
    rider.pickup.mockRejectedValue(noSignal());
    await open("/deliveries/orders/7");
    const user = userEvent.setup();
    await user.click(await button("I have picked it up"));
    await user.click(await button("Mark as delivered"));
    await user.click(await button("Yes, all of it"));
    rider.pickup.mockRejectedValue(new ApiError("Not found", 404));
    answer([]);
    await back();
    const told = await screen.findByRole("alertdialog", { name: "#1042 was not saved" });
    expect(told).toHaveTextContent("You delivered it with no signal.");
    expect(told).toHaveTextContent("You collected AED 240.00");
    expect(rider.deliver).not.toHaveBeenCalled();
    expect(saved.steps.size).toBe(0);
    await user.click(within(told).getByRole("button", { name: "I have read it" }));
    await waitFor(() => expect(saved.notices.size).toBe(0));
  });

  it("does not call a delivery closed when the list is only old", async () => {
    answer([]);
    await open("/deliveries/orders/7");
    expect(await screen.findByText("This delivery is closed")).toBeInTheDocument();
    rider.me.mockRejectedValue(noSignal());
    await back();
    expect(await screen.findAllByText(/No connection/)).not.toHaveLength(0);
    expect(screen.queryByText("This delivery is closed")).toBeNull();
    answer([order()]);
    await back();
    expect(await screen.findByText("Noura Test")).toBeInTheDocument();
  });

  it("never promises an order it could not confirm", async () => {
    answer([], [offer]);
    rider.accept.mockRejectedValue(noSignal());
    await open("/deliveries");
    const user = userEvent.setup();
    await user.click(await button("Accept"));
    expect(await screen.findByRole("alertdialog", { name: "Not confirmed yet" })).toBeInTheDocument();
    answer([]);
    await user.click(await button("OK"));
    expect(await screen.findByText("Not confirmed yet. Do not go to the shop for it")).toBeInTheDocument();
    rider.accept.mockRejectedValue(new ApiError("Taken", 409, "taken"));
    await back();
    expect(await screen.findByRole("alertdialog", { name: "Marina: not yours" })).toHaveTextContent("Already taken");
  });

  it("tells the rider when the order is theirs after all", async () => {
    answer([], [offer]);
    rider.accept.mockRejectedValue(noSignal());
    await open("/deliveries");
    const user = userEvent.setup();
    await user.click(await button("Accept"));
    answer([order({ pickedUp: false })]);
    rider.accept.mockResolvedValue({ accepted: true, stopId: 7 });
    await back();
    const told = await screen.findByRole("alertdialog", { name: "Marina is yours" });
    expect(within(told).getByRole("button", { name: "Open the delivery" })).toBeInTheDocument();
  });

  it("shows a refusal at once while the rider is looking", async () => {
    answer([order()]);
    rider.deliver.mockRejectedValue(new ApiError("A photo is needed", 400, "proof_required"));
    await open("/deliveries/orders/7");
    await userEvent.setup().click(await button("Mark as delivered"));
    expect(await screen.findByText("A photo is needed")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(saved.steps.size).toBe(0);
  });
});

describe("the rider's place", () => {
  it("is asked for with the reason first, and a no does not hold the delivery up", async () => {
    localStorage.removeItem("requital_share_place");
    answer([order()]);
    rider.locationOff.mockResolvedValue({});
    await open("/deliveries/orders/7");
    const why = await screen.findByRole("dialog", { name: "Show your shop where you are?" });
    expect(why).toHaveTextContent("never kept longer than an hour");
    expect(phone.calls).not.toContain("RequitalShell.trackAsk");
    await userEvent.setup().click(within(why).getByRole("button", { name: "Not now" }));
    expect(await button("Mark as delivered")).toBeEnabled();
    expect(phone.calls).not.toContain("RequitalShell.trackAsk");
    expect(rider.locationOn).not.toHaveBeenCalled();
  });

  it("runs while an order is carried and stops with the last one", async () => {
    localStorage.setItem("requital_share_place", "yes");
    phone.answer("RequitalShell.trackState", { permission: "on", gps: true, on: false });
    phone.answer("RequitalShell.trackOn", { permission: "on", gps: true, on: true });
    rider.locationOn.mockResolvedValue({ key: "k", seconds: 20 });
    answer([order()]);
    await open("/deliveries");
    await waitFor(() => expect(phone.options("RequitalShell.trackOn")).toMatchObject({ key: "k", seconds: 20 }));
    // Said only once the phone really runs it.
    expect(screen.queryByText("Your shop sees where you are until this delivery ends")).toBeNull();
    phone.answer("RequitalShell.trackState", { permission: "on", gps: true, on: true });
    expect(await screen.findByText("Your shop sees where you are until this delivery ends")).toBeInTheDocument();
    answer([]);
    await back();
    await waitFor(() => expect(phone.calls).toContain("RequitalShell.trackOff"));
  });
});
