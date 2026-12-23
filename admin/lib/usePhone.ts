"use client";

import { useSyncExternalStore } from "react";

// Phone = below Tailwind's md, the same line every max-md: class uses. Prefer a class;
// this is only for what CSS cannot do (a menu that becomes a bottom sheet).
const QUERY = "(max-width: 767.98px)";

function subscribe(onChange: () => void) {
  const list = typeof window.matchMedia === "function" ? window.matchMedia(QUERY) : null;
  list?.addEventListener("change", onChange);
  return () => list?.removeEventListener("change", onChange);
}

const read = () => typeof window.matchMedia === "function" && window.matchMedia(QUERY).matches;

export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
