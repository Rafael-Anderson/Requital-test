// The phone app only: a rider's deliveries as last loaded, for when the app is opened with
// no signal. They name customers, so the phone keeps them encrypted (SessionVault), for a day
// at most, and signing out takes them away. The screens themselves are kept by public/sw.js.
import { isApp, riderKeep, riderKept } from "./native";
import type { RiderMe, RiderOrder } from "./rider";
import type { AuthUser } from "./types";

export interface SavedRider {
  at: number;
  user: AuthUser;
  me: RiderMe;
  orders: RiderOrder[];
}

/** The start screen opens /deliveries?saved=1 when it finds no signal. */
export const openedSaved = () => typeof window !== "undefined" && isApp() && window.location.pathname.startsWith("/deliveries") && new URLSearchParams(window.location.search).has("saved");

export async function savedRider(): Promise<SavedRider | null> {
  try {
    const kept = await riderKept();
    const saved = kept?.data ? (JSON.parse(kept.data) as SavedRider) : null;
    return saved?.user && saved.me && Array.isArray(saved.orders) ? saved : null;
  } catch {
    return null;
  }
}

// After signing out nothing may be written again by an answer that was still on its way.
let over = false;
export function saveRider(saved: Omit<SavedRider, "at">) {
  if (over || !isApp() || saved.user.impersonating) return;
  void screensKept().then((ready) => {
    if (over || !ready) return;
    // Somebody who also runs the shop starts with their deliveries only while they have some.
    void riderKeep(JSON.stringify({ at: Date.now(), ...saved }), saved.user.role === "rider" || saved.orders.length > 0);
  });
}
/** Somebody signed in: theirs may be kept again. */
export const allowRider = () => void (over = false);
export function forgetRider() {
  over = true;
  return isApp() ? riderKeep(null, false) : Promise.resolve(null);
}

// Asks the app's own worker to keep the rider's screens. False where that is not possible
// (iPhone, an older app): then nothing is saved either.
let kept: Promise<boolean> | null = null;
const screensKept = () =>
  (kept ??= keepScreens().catch(() => false)).then((ok) => {
    if (!ok) kept = null;
    return ok;
  });

async function keepScreens(): Promise<boolean> {
  if (!("serviceWorker" in navigator) || (await riderKept()) === null) return false;
  await navigator.serviceWorker.register("/sw.js?app=1", { scope: "/", updateViaCache: "none" });
  const worker = (await navigator.serviceWorker.ready).active;
  if (!worker) return false;
  const files = performance.getEntriesByType("resource").map((r) => r.name);
  return new Promise<boolean>((done) => {
    const line = new MessageChannel();
    const timer = setTimeout(() => done(false), 60_000);
    line.port1.onmessage = (e) => {
      clearTimeout(timer);
      done(e.data === true);
    };
    worker.postMessage({ keep: "/deliveries", files }, [line.port2]);
  });
}
