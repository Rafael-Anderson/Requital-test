"use client";

// The rider's place, for their own shop, while they carry an order (the phone app only).
// The phone itself reports it (mobile/shell-plugin); this decides when it runs.
import { useSyncExternalStore } from "react";
import { ApiError, rider } from "./api";
import { trackAsk, trackOff, trackOn, trackState } from "./native";

// "gps": allowed, but the phone's own location switch is off.
export type Sharing = "unknown" | "off" | "on" | "blocked" | "gps";
const CHOICE = "requital_share_place";

let state: Sharing = "unknown";
const listeners = new Set<() => void>();
const set = (next: Sharing) => {
  if (next === state) return;
  state = next;
  listeners.forEach((l) => l());
};
export const useSharing = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => "unknown" as Sharing,
  );

/** What the rider answered: null = not asked yet. */
export function sharingChoice(): boolean | null {
  try {
    const v = localStorage.getItem(CHOICE);
    return v === null ? null : v === "yes";
  } catch {
    return false;
  }
}
const choose = (yes: boolean) => {
  try {
    localStorage.setItem(CHOICE, yes ? "yes" : "no");
  } catch {
    // Then it is asked again next time.
  }
};

let busy: Promise<void> | null = null;
/** Runs it, or stops it, to match what the rider is doing. Never throws and never holds a delivery up. */
export function matchSharing(carrying: boolean): Promise<void> {
  const next = (busy ?? Promise.resolve()).then(() => match(carrying)).catch(() => undefined);
  busy = next;
  return next;
}
async function match(carrying: boolean) {
  const now = await trackState();
  if (!now) return;
  if (!carrying || !sharingChoice()) {
    if (now.on) await trackOff();
    return set("off");
  }
  if (now.permission !== "on") return set("blocked");
  if (!now.gps) return set("gps");
  if (now.on) return set("on");
  try {
    const { key, seconds } = await rider.locationOn();
    await trackOn({ key, seconds, title: "Delivery under way", text: "Your shop sees where you are until it ends" });
    // Android starts it a moment later, and may refuse: say it only when it runs.
    await new Promise((r) => setTimeout(r, 500));
    set((await trackState())?.on ? "on" : "off");
  } catch (err) {
    // No signal, or the shop does not have the pick-up yet: tried again with the next change.
    if (err instanceof ApiError) set("off");
  }
}

/** Call it from the rider's own tap, after they have read why. */
export async function agreeToShare(carrying: boolean) {
  choose(true);
  await trackAsk();
  await matchSharing(carrying);
  const now = await trackState();
  if (now && now.permission !== "on") set("blocked");
}
export async function stopSharing() {
  choose(false);
  await matchSharing(false);
  await rider.locationOff().catch(() => undefined);
}
