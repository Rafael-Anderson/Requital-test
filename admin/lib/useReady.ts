"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { pos } from "./api";
import type { KitchenTicket } from "./pos-types";

const EVERY_MS = 6_000;

/** What the kitchen finished and nobody brought yet. `onNew` is told once about each item. */
export function useReady(outletId: number, on: boolean, onNew: (tickets: KitchenTicket[]) => void) {
  const [list, setList] = useState<KitchenTicket[]>([]);
  const known = useRef<Set<number> | null>(null);
  const tell = useRef(onNew);
  useEffect(() => {
    tell.current = onNew;
  }, [onNew]);
  const load = useCallback(async () => {
    try {
      const now = await pos.ready(outletId);
      const seen = known.current;
      const fresh = seen ? now.filter((t) => t.items.some((i) => !seen.has(i.id))) : [];
      known.current = new Set(now.flatMap((t) => t.items.map((i) => i.id)));
      setList(now);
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
  const served = useCallback(
    async (ticket: KitchenTicket) => {
      await pos.served(outletId, ticket.items.map((i) => i.id));
      await load();
    },
    [outletId, load],
  );
  return { list, served };
}
