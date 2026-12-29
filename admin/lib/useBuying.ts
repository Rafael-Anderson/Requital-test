"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getShopBasics, listSuppliers } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { canOpen } from "@/lib/access";
import { buying, type BuyingItem } from "@/lib/buying";
import type { ShopBasics, SupplierListItem } from "@/lib/types";

// Does this shop have the fuller buying, and may this person see it? False until the shop
// has answered.
export function useBuyingOn(): boolean {
  const { user } = useAuth();
  const [on, setOn] = useState(false);
  const allowed = canOpen(user, "/buying");
  useEffect(() => {
    if (!allowed) return;
    let live = true;
    getShopBasics()
      .then((s) => live && setOn(s.buyingPlus === true))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [allowed]);
  return allowed && on;
}

// The old supplier and order pages live in Buying for a shop that has it; a saved link
// still arrives.
export function useMovedToBuying(href: string) {
  const router = useRouter();
  const on = useBuyingOn();
  useEffect(() => {
    if (on) router.replace(href);
  }, [on, href, router]);
}

// One request with its answer, its error and a way to ask again. A late answer to an old
// question is dropped; the old answer stays on screen until the new one is there.
export function useLoad<T>(load: () => Promise<T>, key: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  });
  useEffect(() => {
    let live = true;
    latest
      .current()
      .then((d) => {
        if (!live) return;
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : "Could not load this"));
    return () => {
      live = false;
    };
  }, [key, version]);
  const reload = useCallback(() => {
    setError(null);
    setVersion((v) => v + 1);
  }, []);
  return { data, error, reload, setData };
}

export function useBuyingItems() {
  const { data, error, reload } = useLoad<BuyingItem[]>(buying.items, "items");
  const byId = useMemo(() => new Map((data ?? []).map((i) => [i.id, i])), [data]);
  return { items: data, byId, error, reload };
}

export function useSuppliers() {
  const { data } = useLoad<SupplierListItem[]>(() => listSuppliers("active"), "suppliers");
  return data;
}

export function useBasics() {
  return useLoad<ShopBasics>(getShopBasics, "basics").data;
}
