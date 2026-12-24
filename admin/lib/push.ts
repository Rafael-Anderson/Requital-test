// Notifications on this phone. Only ever an extra: the open app also polls.
import { rider, staffPush } from "./api";
import { forgetSession, isApp } from "./native";

// Riders and shop staff each have their own endpoints; the phone's side is the same.
type PushApi = Pick<typeof staffPush, "pushOn" | "pushOff">;

export type PushState =
  | "unavailable" // Requital has no key, or this browser (or the phone app, for now) cannot do it
  | "install" // iPhone: only works from the Home Screen
  | "blocked" // the person said no in the browser's own question
  | "off"
  | "on";

// The phone app gets its alerts from Apple and Google, not through a browser's own push.
const can = () => typeof window !== "undefined" && !isApp() && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export const isIPhone = () =>
  typeof navigator !== "undefined" && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

export const isInstalled = () =>
  typeof window !== "undefined" &&
  (window.matchMedia?.("(display-mode: standalone)").matches === true || (navigator as { standalone?: boolean }).standalone === true);

// Shows notifications and the "no connection" page. It never stores shop data.
export function registerWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator) || isApp()) return Promise.resolve(null);
  return navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => null);
}

const toBytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

const sameKey = (sub: PushSubscription, key: string) => {
  const has = sub.options?.applicationServerKey;
  const want = toBytes(key);
  return !!has && has.byteLength === want.length && new Uint8Array(has).every((b, i) => b === want[i]);
};

async function save(sub: PushSubscription, api: PushApi) {
  const { endpoint, keys } = sub.toJSON();
  await api.pushOn({ endpoint: endpoint!, p256dh: keys!.p256dh, auth: keys!.auth });
}

// What the phone is set to now. An existing subscription is saved again, so a
// new login on the same phone is the one that gets the messages.
export async function readPush(key: string | null, api: PushApi = rider): Promise<PushState> {
  if (!key || isApp()) return "unavailable";
  if (isIPhone() && !isInstalled()) return "install";
  if (!can()) return "unavailable";
  if (Notification.permission === "denied") return "blocked";
  const sub = await (await registerWorker())?.pushManager.getSubscription();
  if (!sub || Notification.permission !== "granted") return "off";
  if (!sameKey(sub, key)) {
    await sub.unsubscribe();
    return "off";
  }
  await save(sub, api);
  return "on";
}

// Call it from a tap: the browser only asks then.
export async function turnPushOn(key: string, api: PushApi = rider): Promise<PushState> {
  if ((await Notification.requestPermission()) !== "granted") return Notification.permission === "denied" ? "blocked" : "off";
  await registerWorker();
  const reg = await navigator.serviceWorker.ready;
  const old = await reg.pushManager.getSubscription();
  if (old && !sameKey(old, key)) await old.unsubscribe();
  await save(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(key) }), api);
  return "on";
}

export async function turnPushOff(api: PushApi = rider): Promise<PushState> {
  await api.pushOff();
  await dropPush();
  return "off";
}

async function dropPush() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const regs = await navigator.serviceWorker.getRegistrations();
  await Promise.all(
    regs.map(async (r) => {
      (await r.getNotifications?.())?.forEach((n) => n.close());
      await (await r.pushManager?.getSubscription())?.unsubscribe();
    }),
  );
}

// Somebody who turned them on earlier: tie them to this login again. Asks nothing and
// registers nothing for everybody else.
export async function keepStaffPush() {
  if (!can() || Notification.permission !== "granted") return;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!(await reg?.pushManager.getSubscription())) return;
  await readPush((await staffPush.key()).key, staffPush);
}

// An open app has already shown what these say.
export async function clearNotifications() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration();
  (await reg?.getNotifications?.())?.forEach((n) => n.close());
}

const KEEP = ["requital_theme", "requital_mute_order_sound"];

// Somebody hands this phone on: no notifications and nothing they typed or chose
// stay behind. Only the phone's own look and sound are kept. The server has
// already ended the session's notifications; this is the phone's side, so a slow
// connection may not hold up signing out.
export async function forgetPerson() {
  try {
    const kept = KEEP.map((k) => [k, localStorage.getItem(k)] as const);
    localStorage.clear();
    sessionStorage.clear();
    for (const [k, v] of kept) if (v !== null) localStorage.setItem(k, v);
  } catch {
    // Storage can be blocked: then there was nothing in it.
  }
  await forgetSession();
  await Promise.race([dropPush().catch(() => undefined), new Promise((r) => setTimeout(r, 2500))]);
}
