"use client";

import { useEffect, useSyncExternalStore } from "react";
import { reportMapsError, reportMapsWorking } from "@/lib/api";
import { getMapsFailure, subscribeMapsFailure, type MapsFailure } from "@/lib/google-maps-loader";

// One beacon per error code per page load, however many components ask.
const reported = new Set<string>();

// The current Google Maps failure for this page, or null while Maps is fine (or
// has not been asked for yet: the loader only runs once a MapPicker mounts).
// With a shopSlug it also tells the backend about a NAMED error, once, so the
// merchant sees a key/referrer problem on this host. Nothing here is rendered
// to the shopper.
export function useMapsFailure(shopSlug?: string): MapsFailure | null {
  const failure = useSyncExternalStore(subscribeMapsFailure, getMapsFailure, () => null);
  const code = failure?.code ?? null;
  useEffect(() => {
    if (!shopSlug || !code || reported.has(code)) return;
    reported.add(code);
    reportMapsError(shopSlug, code, window.location.host);
  }, [shopSlug, code]);
  return failure;
}

// Google shows some refusals only after the first tiles are drawn.
const SETTLE_MS = 5000;
const TOLD_KEY = "maps-ok";

// Tells platform staff that the map really was drawn on this shop's own web address: at
// most once a day per browser, and never from an address of ours, which the key covers.
export function watchMapWorks(map: google.maps.Map, shopSlug: string, host = window.location.hostname): void {
  if (!host.includes(".") || host === "requital.io" || host.endsWith(".requital.io")) return;
  const today = new Date().toISOString().slice(0, 10);
  try {
    if (localStorage.getItem(TOLD_KEY) === today) return;
  } catch {
    // No storage: it is told again, which does no harm.
  }
  const listener = map.addListener("tilesloaded", () => {
    listener.remove();
    setTimeout(() => {
      if (getMapsFailure()) return;
      reportMapsWorking(shopSlug, host);
      try {
        localStorage.setItem(TOLD_KEY, today);
      } catch {
        // As above.
      }
    }, SETTLE_MS);
  });
}

// Test seam only.
export function resetMapsBeaconForTests() {
  reported.clear();
}
