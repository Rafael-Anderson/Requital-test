"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { getAvailability } from "@/lib/api";
import type { AvailableDay, OrderType } from "@/lib/types";

// How far ahead a shopper can choose while the shop manages its dates.
export const DAYS_AHEAD = 92;

export interface Availability {
  // null while it loads, or when it could not be loaded: the checkout then shows the shop's
  // ordinary hours, and the server still decides when the order is placed.
  days: Map<string, AvailableDay> | null;
  loading: boolean;
  // This cart cannot be ordered without a date.
  required: boolean;
  reload: () => void;
}

/** The dates and times that are free, for a shop that manages them. `on` false asks nothing. */
export function useAvailability(shopSlug: string, on: boolean, q: { outletId: number | null; orderType: OrderType | null; from: string; productIds: number[] }): Availability {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; days: Map<string, AvailableDay> | null; required: boolean } | null>(null);
  const products = [...new Set(q.productIds)].sort((a, b) => a - b).join();
  const ask = on && q.outletId && q.orderType ? `${q.outletId}|${q.orderType}|${q.from}|${products}` : null;
  const key = ask && `${ask}|${attempt}`;

  useEffect(() => {
    if (!key || !q.outletId || !q.orderType) return;
    const controller = new AbortController();
    getAvailability(
      shopSlug,
      { outletId: q.outletId, orderType: q.orderType, from: q.from, days: DAYS_AHEAD, productIds: products ? products.split(",").map(Number) : [] },
      controller.signal,
    )
      .then((r) => setResult({ key, required: r.required, days: new Map(r.days.map((d) => [d.day, d])) }))
      .catch(() => {
        // The last answer for the same question is still better than none.
        if (!controller.signal.aborted) setResult((old) => (old && ask && old.key.startsWith(`${ask}|`) ? { ...old, key } : { key, days: null, required: true }));
      });
    return () => controller.abort();
    // Everything it asks with is in `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopSlug, key]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  // Another shopper may take the last place while this page is open.
  useEffect(() => {
    if (!ask) return;
    const id = setInterval(reload, 60_000);
    return () => clearInterval(id);
  }, [ask, reload]);

  const mine = result && ask && result.key.startsWith(`${ask}|`) ? result : null;
  return useMemo(() => ({ days: mine?.days ?? null, loading: !!ask && !mine, required: !!ask && (mine?.required ?? true), reload }), [mine, ask, reload]);
}

/** The first free time at or after the one that was wanted, or null. */
export function nextFree(days: Map<string, AvailableDay> | null, wantedDay: string, wantedSlot?: string): { day: string; slot: string } | null {
  if (!days) return null;
  for (const d of days.values()) {
    if (d.day < wantedDay || d.state !== "open") continue;
    const after = d.day === wantedDay && wantedSlot ? d.slots.findIndex((s) => s.slot === wantedSlot) : -1;
    const free = d.slots.find((s, i) => i > after && !s.full);
    if (free) return { day: d.day, slot: free.slot };
  }
  return null;
}
