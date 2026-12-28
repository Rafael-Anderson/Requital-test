"use client";

import { useEffect, useRef } from "react";

// A barcode scanner is a very fast keyboard that ends with Enter. Nobody types this fast,
// so the keys are only taken when they come in one burst and no field has the cursor.
const BURST_MS = 45;

export function useScanner(onCode: (code: string) => void, on = true) {
  const act = useRef(onCode);
  useEffect(() => {
    act.current = onCode;
  });
  useEffect(() => {
    if (!on) return;
    let typed = "";
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement | null;
      if (at?.closest?.("input, textarea, select, [contenteditable=true]") || e.ctrlKey || e.metaKey || e.altKey) return;
      const now = performance.now();
      if (now - last > BURST_MS) typed = "";
      last = now;
      if (e.key === "Enter") {
        if (typed.length < 4) return;
        // Not also a press on the button that had the focus.
        e.preventDefault();
        e.stopPropagation();
        act.current(typed);
        typed = "";
      } else if (e.key.length === 1) typed += e.key;
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [on]);
}
