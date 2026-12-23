"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getRiderState, getShopBasics, listLiveOffers } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { canWorkOrders } from "@/lib/access";
import type { LiveOffer, RiderState } from "@/lib/riders";

const LIVE_POLL_MS = 5_000;

// Does this shop use rider accounts, and may this person send orders to them?
export function useRidersOn(): boolean {
  return useRiderAccounts() === true;
}

// The same, but null until the shop has answered, for a page that looks
// different with and without rider accounts.
export function useRiderAccounts(): boolean | null {
  const { user } = useAuth();
  const [on, setOn] = useState<boolean | null>(null);
  const allowed = canWorkOrders(user);
  useEffect(() => {
    if (!allowed) return;
    let live = true;
    getShopBasics()
      .then((s) => live && setOn(s.riderAccounts === true))
      .catch(() => live && setOn(false));
    return () => {
      live = false;
    };
  }, [allowed]);
  return allowed ? on : false;
}

// Offers running now and orders that need somebody to look, by order.
export function useLiveOffers(on: boolean, everyMs = LIVE_POLL_MS) {
  const [offers, setOffers] = useState<LiveOffer[]>([]);
  const refresh = useCallback(async () => {
    try {
      setOffers(await listLiveOffers());
    } catch {
      // Keeps the last answer: the next poll tries again.
    }
  }, []);
  useEffect(() => {
    if (!on) return;
    const first = setTimeout(refresh, 0);
    const id = setInterval(refresh, everyMs);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [on, refresh, everyMs]);
  return { offers, refresh };
}

// One order's rider state, asked again while something can still happen.
export function useRiderState(orderId: number, on: boolean) {
  const [state, setState] = useState<RiderState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      setState(await getRiderState(orderId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the riders");
    }
  }, [orderId]);
  useEffect(() => {
    if (!on) return;
    const first = setTimeout(refresh, 0);
    const id = setInterval(refresh, LIVE_POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [on, refresh]);
  return { state, error, refresh, setState };
}

// Counts a server-given number of seconds down between polls.
export function useCountdown(secondsLeft: number | null): number {
  const [shown, setShown] = useState(secondsLeft ?? 0);
  const start = useRef({ at: 0, from: 0 });
  useEffect(() => {
    start.current = { at: Date.now(), from: secondsLeft ?? 0 };
    const tick = () => setShown(Math.max(0, start.current.from - Math.floor((Date.now() - start.current.at) / 1000)));
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 250);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [secondsLeft]);
  return shown;
}
