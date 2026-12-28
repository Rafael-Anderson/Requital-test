"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { pos } from "./api";
import type { GuestRequest, PosGuests } from "./pos-types";

const EVERY_MS = 6_000;
const NOTHING: PosGuests = { requests: [], bookings: { waiting: 0, soon: [] } };

/** What guests sent from their tables, and who comes soon. `onNew` is told once about each. */
export function useGuests(outletId: number, on: boolean, onNew: (list: GuestRequest[]) => void) {
  const [now, setNow] = useState<PosGuests>(NOTHING);
  const known = useRef<Set<number> | null>(null);
  const tell = useRef(onNew);
  useEffect(() => {
    tell.current = onNew;
  }, [onNew]);
  const load = useCallback(async () => {
    try {
      const next = await pos.guests(outletId);
      const seen = known.current;
      // Also what was waiting before this screen opened: nobody may have heard it.
      const fresh = next.requests.filter((r) => !seen?.has(r.id));
      known.current = new Set(next.requests.map((r) => r.id));
      setNow(next);
      if (fresh.length) tell.current(fresh);
    } catch {
      // The till already says when there is no internet.
    }
  }, [outletId]);
  useEffect(() => {
    if (!on) return;
    void Promise.resolve().then(load);
    const id = setInterval(() => document.visibilityState === "visible" && void load(), EVERY_MS);
    return () => clearInterval(id);
  }, [on, load]);
  return { ...now, load };
}
