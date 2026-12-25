import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { inTheApp, notInTheApp } from "./native-test";
import type { SavedRider } from "./saved-rider";

// What is kept on the phone for a rider who opens the app with no signal.
const row = { user: { id: 9, role: "rider" }, me: { name: "Test Rider" }, orders: [] } as unknown as Omit<SavedRider, "at">;
let phone: ReturnType<typeof inTheApp>;
let screens: boolean;

beforeEach(() => {
  vi.resetModules();
  phone = inTheApp("1.2.0");
  phone.answer("RequitalShell.riderKept", {});
  screens = true;
  const active = { postMessage: (_: unknown, [port]: MessagePort[]) => port.postMessage(screens) };
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { register: vi.fn(async () => ({})), ready: Promise.resolve({ active }) } });
});
afterEach(() => {
  notInTheApp();
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
});
const settle = () => new Promise((r) => setTimeout(r, 60));
const saves = () => phone.calls.filter((c) => c === "RequitalShell.riderKeep").length;

it("saves once the screens are on the phone too, and reads it back", async () => {
  const { saveRider, savedRider } = await import("./saved-rider");
  saveRider(row);
  await vi.waitFor(() => expect(saves()).toBe(1));
  const given = phone.options("RequitalShell.riderKeep") as { data: string; opens: boolean };
  expect(given.opens).toBe(true);
  phone.answer("RequitalShell.riderKept", { data: given.data });
  expect((await savedRider())?.user.id).toBe(9);
});

it("a shop owner with nothing to deliver does not start on the deliveries", async () => {
  const { saveRider } = await import("./saved-rider");
  saveRider({ ...row, user: { ...row.user, role: "admin" } });
  await vi.waitFor(() => expect(saves()).toBe(1));
  expect(phone.options("RequitalShell.riderKeep")).toMatchObject({ opens: false });
});

it("saves nothing without the screens, in an older app, or while Requital staff look on", async () => {
  screens = false;
  let { saveRider } = await import("./saved-rider");
  saveRider(row);
  await settle();
  screens = true;
  saveRider({ ...row, user: { ...row.user, impersonating: true } });
  await settle();
  vi.resetModules();
  phone.fail("RequitalShell.riderKept");
  ({ saveRider } = await import("./saved-rider"));
  saveRider(row);
  await settle();
  expect(saves()).toBe(0);
});

it("signing out wipes it, and a late answer cannot bring it back", async () => {
  const { saveRider, forgetRider } = await import("./saved-rider");
  await forgetRider();
  expect(phone.options("RequitalShell.riderKeep")).toEqual({});
  saveRider(row);
  await settle();
  expect(saves()).toBe(1);
});
