import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inTheApp, notInTheApp } from "@/lib/native-test";

const api = vi.hoisted(() => ({ get: vi.fn(), choose: vi.fn(), deviceOn: vi.fn(), deviceOff: vi.fn(), test: vi.fn() }));
vi.mock("@/lib/api", () => ({ alerts: api, ApiError: class extends Error {} }));

const google = { projectId: "p", appId: "1:2:android:3", apiKey: "k", senderId: "2" };
const settings = (over = {}) => ({ android: google, ios: false, topics: ["marketplace", "orders"], off: [], mutedSeconds: 0, ...over });
let phone: ReturnType<typeof inTheApp>;
const phoneIs = (permission: string, on = false, loud = true) => phone.answer("RequitalShell.alertState", { permission, on, loud });

// The answers are kept between screens, so each test starts with a fresh copy.
async function open(what: "rows" | "nudge" = "rows") {
  vi.resetModules();
  const [{ default: Rows }, { default: Nudge }, { ToastProvider }] = await Promise.all([import("./AlertRows"), import("./AlertNudge"), import("@/components/ui/Toast")]);
  return render(<ToastProvider>{what === "rows" ? <Rows /> : <Nudge who="staff" />}</ToastProvider>);
}
const main = () => screen.findByRole("switch", { name: /Alerts on this phone/ });

beforeEach(() => {
  vi.resetAllMocks();
  api.get.mockResolvedValue(settings());
  api.deviceOn.mockResolvedValue(undefined);
  api.deviceOff.mockResolvedValue(undefined);
  phone = inTheApp("1.1.0");
  phone.answer("RequitalShell.alertOn", { address: "phone-address" });
  phoneIs("on", true);
});
afterEach(() => {
  cleanup();
  notInTheApp();
  localStorage.clear();
});

describe("alerts on this phone", () => {
  it("turns them on only after the person asks, and saves this phone for them", async () => {
    phoneIs("ask");
    phone.answer("RequitalShell.alertAsk", { permission: "on", on: false, loud: true });
    await open();
    expect(await main()).not.toBeChecked();
    expect(phone.calls).not.toContain("RequitalShell.alertAsk");
    expect(api.deviceOn).not.toHaveBeenCalled();
    const row = await main();
    phoneIs("on", true);
    await userEvent.click(row);
    await waitFor(async () => expect(await main()).toBeChecked());
    expect(phone.options("RequitalShell.alertOn")).toEqual(google);
    expect(api.deviceOn).toHaveBeenCalledWith({ platform: "android", address: "phone-address" });
  });

  it("says plainly that the phone blocks them, shows the way out, and looks again on return", async () => {
    phoneIs("blocked");
    await open();
    expect(await screen.findByText(/This phone blocks alerts from Requital/)).toBeVisible();
    expect(screen.queryByRole("switch")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open the phone's settings" }));
    expect(phone.options("RequitalShell.phoneSettings")).toEqual({ page: "alerts" });
    phoneIs("on", true);
    act(() => phone.say("resume"));
    expect(await main()).toBeChecked();
  });

  it("says when the phone shows them without a sound", async () => {
    phoneIs("on", true, false);
    await open();
    expect(await screen.findByText("This phone shows them, but without a sound")).toBeVisible();
    expect(screen.getByRole("button", { name: /Turn the sound on/ })).toBeVisible();
  });

  it("is honest without the keys, without Google's services and in an older app", async () => {
    api.get.mockResolvedValue(settings({ android: null }));
    await open();
    expect(await screen.findByText(/Requital is still setting this up/)).toBeVisible();
    cleanup();
    api.get.mockResolvedValue(settings());
    phone.fail("RequitalShell.alertOn");
    await open();
    expect(await screen.findByText(/It needs Google Play services/)).toBeVisible();
    cleanup();
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 16) RequitalApp/1.0.0");
    await open();
    expect(await screen.findByText(/Update the app for alerts/)).toBeVisible();
  });

  it("turns them off here and at Requital", async () => {
    await open();
    await userEvent.click(await main());
    await waitFor(async () => expect(await main()).not.toBeChecked());
    expect(api.deviceOff).toHaveBeenCalledOnce();
    expect(phone.calls).toContain("RequitalShell.alertOff");
  });

  it("lets the person choose what they hear, only from what they may see, and mute it", async () => {
    api.get.mockResolvedValue(settings({ off: ["orders"] }));
    api.choose.mockImplementation(async (d: { off?: string[]; muteMinutes?: number }) => ({ off: d.off ?? ["orders"], mutedSeconds: (d.muteMinutes ?? 0) * 60 }));
    await open();
    await main();
    expect(screen.getByRole("switch", { name: /Marketplace orders/ })).toBeChecked();
    expect(screen.getByRole("switch", { name: /Your shop's orders/ })).not.toBeChecked();
    expect(screen.queryByRole("switch", { name: /New orders to deliver/ })).toBeNull();
    await userEvent.click(screen.getByRole("switch", { name: /Marketplace orders/ }));
    expect(api.choose).toHaveBeenLastCalledWith({ off: ["orders", "marketplace"] });
    await userEvent.click(screen.getByRole("button", { name: "Mute for 1 hour" }));
    expect(await screen.findByText("Muted for 1 h")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Turn alerts back on" }));
    expect(api.choose).toHaveBeenLastCalledWith({ muteMinutes: 0 });
    expect(await screen.findByText("Mute for a while")).toBeVisible();
  });
});

describe("the reminder on the first screen", () => {
  it("can be put off while they are only off, but a phone that blocks them is always said", async () => {
    phoneIs("ask");
    await open("nudge");
    await userEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(screen.queryByTestId("alert-nudge")).toBeNull();
    cleanup();
    phoneIs("blocked");
    await open("nudge");
    expect(await screen.findByText("This phone blocks new order alerts")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
  });

  it("is not there once they are on, or in a browser", async () => {
    await open("nudge");
    await waitFor(() => expect(api.deviceOn).toHaveBeenCalled());
    expect(screen.queryByTestId("alert-nudge")).toBeNull();
    cleanup();
    notInTheApp();
    api.get.mockClear();
    await open("nudge");
    expect(api.get).not.toHaveBeenCalled();
  });
});
