"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { alerts as api } from "./api";
import { readPhoneAlerts, turnAlertsOff, turnAlertsOn, type AlertChoices, type AlertSettings, type PhoneAlerts } from "./alerts";
import { isApp, onPhone } from "./native";

interface Known {
  settings: AlertSettings | null;
  // This phone. Null in a browser and while it is being asked.
  phone: PhoneAlerts | null;
  failed: boolean;
  // When the mute ends, on this device's clock.
  mutedUntil: number;
}
// One answer for every place that shows it.
let known: Known = { settings: null, phone: null, failed: false, mutedUntil: 0 };
const START = known;
const listeners = new Set<() => void>();
const set = (next: Partial<Known>) => {
  known = { ...known, ...next };
  listeners.forEach((l) => l());
};
const until = (c: AlertChoices) => (c.mutedSeconds > 0 ? Date.now() + c.mutedSeconds * 1000 : 0);

let asking: Promise<void> | null = null;
const load = () =>
  (asking ??= (async () => {
    try {
      const settings = await api.get();
      set({ settings, mutedUntil: until(settings), ...(isApp() ? { phone: await readPhoneAlerts(settings) } : {}), failed: false });
    } catch {
      set({ failed: true });
    }
  })().finally(() => (asking = null)));

/** The person's alerts and what this phone does with them. `on` false: nothing is asked. */
export function useAlerts(on = true) {
  const now = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => known,
    () => START,
  );
  useEffect(() => {
    if (!on) return;
    void load();
    // Back from the phone's settings: they may have changed.
    return onPhone("resume", () => void load());
  }, [on]);

  const choose = useCallback(async (data: Parameters<typeof api.choose>[0]) => {
    const answer = await api.choose(data);
    set({ settings: known.settings && { ...known.settings, ...answer }, mutedUntil: until(answer) });
  }, []);
  const turn = useCallback(async (want: boolean) => {
    if (!known.settings) return;
    set({ phone: want ? await turnAlertsOn(known.settings) : await turnAlertsOff() });
  }, []);
  return { ...now, reload: load, choose, turn };
}
