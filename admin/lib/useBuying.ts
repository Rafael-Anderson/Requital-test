"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { getShopBasics, listSuppliers } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { canOpen } from "@/lib/access";
import { buying, type BuyingItem } from "@/lib/buying";
import { useOutletFilter } from "@/lib/outlet-context";
import { useToast } from "@/components/ui/Toast";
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
  const path = usePathname();
  const on = useBuyingOn();
  useEffect(() => {
    if (on && !path.startsWith("/buying")) router.replace(href);
  }, [on, path, href, router]);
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

// Runs one action: the button waits, a success is said, a failure is said and answers undefined.
export function useAct() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const act = useCallback(
    async <T,>(action: () => Promise<T>, done?: string): Promise<T | undefined> => {
      setBusy(true);
      try {
        const answer = await action();
        if (done) toast(done);
        return answer;
      } catch (e) {
        toast(e instanceof Error ? e.message : "That did not work. Try again.", "error");
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );
  return { busy, act, toast };
}

// The one branch there is, or the one picked in the branch bar.
export function useStartOutlet() {
  const { outlets, selectedOutletId } = useOutletFilter();
  return selectedOutletId ?? (outlets.length === 1 ? outlets[0].id : null);
}
