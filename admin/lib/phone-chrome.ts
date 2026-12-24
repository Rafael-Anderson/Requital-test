"use client";

import { useEffect, useId, useLayoutEffect, useSyncExternalStore, type RefObject } from "react";
import type { LucideIcon } from "lucide-react";
import { ClipboardList, House, Menu, Motorbike, Package } from "lucide-react";
import { canOpen } from "@/lib/access";
import type { AuthUser } from "@/lib/types";

// What the phone's top and bottom bars show. A page says it with the parts it already
// uses (PageTitle, BackButton, Tabs, ActionBar), so no page sets the bars by hand, and
// desktop never reads any of it.
export interface PhoneTab {
  href: string;
  label: string;
}

interface Chrome {
  title: string;
  subtitle: string;
  back: string | null;
  tabs: PhoneTab[];
  // Pages with their own fixed action hide the bottom bar.
  actionBars: number;
  waiting: number;
  // What the page can filter, sort or export: id -> is it narrowing the list right now?
  filters: Record<string, boolean>;
  filterSlot: HTMLElement | null;
}

let state: Chrome = { title: "", subtitle: "", back: null, tabs: [], actionBars: 0, waiting: 0, filters: {}, filterSlot: null };
const listeners = new Set<() => void>();

function set(next: Partial<Chrome>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

export function usePhoneChrome(): Chrome {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

// A layout and the page inside it can both have a heading (the outlet editor does): the
// one that appeared last names the screen.
const titles = new Map<string, { title: string; subtitle: string }>();
function showTitle() {
  const top = [...titles.values()].at(-1) ?? { title: "", subtitle: "" };
  if (top.title !== state.title || top.subtitle !== state.subtitle) set(top);
}

export function usePhoneTitle(ref: RefObject<HTMLElement | null>, subtitle = "") {
  const id = useId();
  // Every render: a title often fills in once the record has loaded.
  useIsomorphicLayoutEffect(() => {
    titles.set(id, { title: ref.current?.dataset.phoneTitle || ref.current?.textContent?.trim() || "", subtitle });
    showTitle();
  });
  useIsomorphicLayoutEffect(
    () => () => {
      titles.delete(id);
      showTitle();
    },
    [id],
  );
}

// The same for the back arrow. `null` leaves it to whoever else names a parent.
const backs = new Map<string, string>();
export function usePhoneBack(href: string | null) {
  const id = useId();
  useIsomorphicLayoutEffect(() => {
    if (href === null) return;
    backs.set(id, href);
    set({ back: href });
    return () => {
      backs.delete(id);
      set({ back: [...backs.values()].at(-1) ?? null });
    };
  }, [id, href]);
}

export function usePhoneTabs(tabs: PhoneTab[]) {
  const key = tabs.map((t) => `${t.href}|${t.label}`).join("\n");
  useIsomorphicLayoutEffect(() => {
    set({ tabs: key ? key.split("\n").map((line) => ({ href: line.split("|")[0], label: line.slice(line.indexOf("|") + 1) })) : [] });
    return () => set({ tabs: [] });
  }, [key]);
}

export function usePhoneActionBar(on: boolean) {
  useIsomorphicLayoutEffect(() => {
    if (!on) return;
    set({ actionBars: state.actionBars + 1 });
    return () => set({ actionBars: state.actionBars - 1 });
  }, [on]);
}

export function usePhoneFilterSource(id: string, on: boolean, active: boolean) {
  useIsomorphicLayoutEffect(() => {
    if (!on) return;
    set({ filters: { ...state.filters, [id]: active } });
    return () => {
      const { [id]: _, ...rest } = state.filters;
      set({ filters: rest });
    };
  }, [id, on, active]);
}

export const setFilterSlot = (filterSlot: HTMLElement | null) => set({ filterSlot });

// Orders somebody can still accept: NewOrderBanner already counts them for the whole app.
export function setWaitingOrders(waiting: number) {
  if (waiting !== state.waiting) set({ waiting });
}

export interface BarItem {
  href: string;
  label: string;
  icon: LucideIcon;
  // Paths that light this item up besides its own.
  also?: string[];
}

// The bottom bar, by role. Delivery is only there for people who send orders out.
export function barItems(user: AuthUser | null | undefined): BarItem[] {
  return [
    { href: "/", label: "Home", icon: House },
    { href: "/orders", label: "Orders", icon: ClipboardList },
    { href: "/products", label: "Products", icon: Package },
    { href: "/orders/drivers", label: "Delivery", icon: Motorbike, also: ["/orders/runs", "/orders/external-delivery"] },
    { href: "/more", label: "More", icon: Menu },
  ].filter((item) => item.href === "/more" || canOpen(user, item.href));
}

// The five main screens keep their large title and the shop's logo above them. A role
// that has no button for one of them cannot open it either, so this needs no user.
const MAIN = ["/", "/orders", "/products", "/orders/drivers", "/more"];
export const isMainScreen = (path: string) => MAIN.includes(path);

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

export function activeBarItem(items: BarItem[], path: string): string {
  // Delivery sits under /orders, so the longest match wins.
  const hit = items
    .filter((i) => i.href !== "/" && i.href !== "/more")
    .flatMap((i) => [i.href, ...(i.also ?? [])].map((base) => ({ href: i.href, base })))
    .filter(({ base }) => under(path, base))
    .sort((a, b) => b.base.length - a.base.length)[0];
  return hit?.href ?? (path === "/" ? "/" : "/more");
}

// Where the back arrow goes. Pages name their own parent; "/" means the desktop home
// tiles, which on a phone is the section's first page, or More.
export function phoneBackFor(path: string, named: string | null, tabs: PhoneTab[], user: AuthUser | null | undefined): string {
  if (named && named !== "/") return named;
  const root = `/${path.split("/")[1]}`;
  if (root === "/settings" && path !== root) return root;
  const first = tabs[0]?.href;
  if (first && first !== path) return first;
  if (root !== path && ["/orders", "/products"].includes(root) && canOpen(user, root)) return root;
  return "/more";
}
