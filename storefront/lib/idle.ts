"use client";

import { useEffect, useState } from "react";

// Runs `cb` when the browser is idle (requestIdleCallback), or after `timeout` ms
// at the latest, so non-essential work (third-party analytics scripts, floating
// widgets) never competes with hydration and the first paint. Where
// requestIdleCallback does not exist (Safari) it falls back to a short timer
// after the current task. Returns a cancel function.
export const IDLE_TIMEOUT_MS = 3000;
const FALLBACK_DELAY_MS = 1500;

export function whenIdle(cb: () => void, timeout: number = IDLE_TIMEOUT_MS): () => void {
  if (typeof window === "undefined") return () => {};
  const w = window as Window & {
    requestIdleCallback?: (fn: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof w.requestIdleCallback === "function") {
    const id = w.requestIdleCallback(cb, { timeout });
    return () => w.cancelIdleCallback?.(id);
  }
  const t = setTimeout(cb, Math.min(FALLBACK_DELAY_MS, timeout));
  return () => clearTimeout(t);
}

// false on the server and the first client render, true once the browser has
// been idle once: mount non-essential UI behind it.
export function useIdle(timeout: number = IDLE_TIMEOUT_MS): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => whenIdle(() => setIdle(true), timeout), [timeout]);
  return idle;
}
