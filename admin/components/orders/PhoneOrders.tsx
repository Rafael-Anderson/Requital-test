"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarClock, CalendarDays, ChevronLeft, ChevronRight, Search } from "lucide-react";
import LoadFailed from "@/components/ui/LoadFailed";
import Skeleton from "@/components/ui/Skeleton";
import { useOrderLimitsOn } from "@/lib/order-limits";
import PhoneOrderCard, { type CardActions } from "@/components/orders/PhoneOrderCard";
import { CARD, SOFT, TITLE } from "@/components/phone/look";
import { listOrders } from "@/lib/api";
import { dayLabel, dueLabel, isDueToday, listOf, startOfToday, type OrderList } from "@/lib/order-view";
import { splitByDeadline } from "@/lib/channels";
import type { LiveOffer } from "@/lib/riders";
import type { ListOrdersParams } from "@/lib/api";
import type { Order } from "@/lib/types";

const TABS: { key: OrderList; label: string; empty: string }[] = [
  { key: "new", label: "New", empty: "No new orders. They show here the moment they arrive." },
  { key: "prep", label: "Prep", empty: "Nothing to prepare right now." },
  { key: "out", label: "Out", empty: "Nothing is out for delivery." },
  { key: "done", label: "Done", empty: "No orders delivered yet today." },
];

// The phone's Orders screen: four lists with their counts instead of the board. Orders
// accepted for another day wait behind their own row on New and Prep, by day.
export default function PhoneOrders({
  orders,
  error,
  onRetry,
  filters,
  searching,
  offerOf,
  ridersOn,
  canWork,
  on,
}: {
  orders: Order[] | null;
  error: string | null;
  onRetry: () => void;
  filters: ListOrdersParams;
  searching: boolean;
  offerOf: Map<number, LiveOffer>;
  ridersOn: boolean;
  canWork: boolean;
  on: CardActions;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const asked = params.get("show") as OrderList | null;
  const show: OrderList = asked && (asked === "later" || TABS.some((t) => t.key === asked)) ? asked : "new";
  const [done, setDone] = useState<{ rows: Order[]; total: number } | null>(null);
  const [doneFailed, setDoneFailed] = useState(false);
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ q: string; rows: Order[] } | null>(null);

  const limitsOn = useOrderLimitsOn();
  const go = (key: OrderList) => {
    const next = new URLSearchParams(params.toString());
    next.set("show", key);
    router.replace(`${path}?${next}`, { scroll: false });
  };

  // Read again with every refresh of the live orders: one that just left them is here.
  useEffect(() => {
    if (!orders) return;
    let live = true;
    listOrders({ ...filters, statuses: undefined, deliveredSince: startOfToday(), pageSize: 100 })
      .then((r) => {
        if (!live) return;
        setDone({ rows: r.data, total: r.total });
        setDoneFailed(false);
      })
      .catch(() => live && setDoneFailed(true));
    return () => {
      live = false;
    };
  }, [orders, filters]);

  const q = searching ? text.trim() : "";
  useEffect(() => {
    if (!q) return;
    let live = true;
    const t = setTimeout(() => {
      listOrders({ outletId: filters.outletId, search: q, pageSize: 30 })
        .then((r) => live && setFound({ q, rows: r.data }))
        .catch(() => live && setFound({ q, rows: [] }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, filters.outletId]);

  const lists = useMemo(() => {
    const by: Record<OrderList, Order[]> = { new: [], prep: [], out: [], done: [], later: [] };
    for (const o of orders ?? []) {
      const key = listOf(o);
      if (key) by[key].push(o);
    }
    by.later.sort((a, b) => (a.deliveryDate ?? "").localeCompare(b.deliveryDate ?? ""));
    by.done = done?.rows ?? [];
    const { open, late } = splitByDeadline(by.new, (o) => o.marketplace?.acceptBy);
    by.new = open;
    return { ...by, late };
  }, [orders, done]);
  const count = (key: OrderList) => (key === "done" ? done?.total : orders ? lists[key].length : undefined);

  const card = (o: Order) => <PhoneOrderCard key={o.id} order={o} offer={offerOf.get(o.id)} ridersOn={ridersOn} canWork={canWork} on={on} />;
  const waiting = (
    <div role="status" aria-label="Loading orders" className="space-y-3">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-[150px] w-full rounded-[18px]" />
      ))}
    </div>
  );
  const nothing = (line: string) => <p className={`${CARD} px-6 py-12 text-center text-[15px] ${SOFT}`}>{line}</p>;

  if (searching) {
    return (
      <div className="md:hidden">
        <div className="relative mb-3">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input type="search" autoFocus enterKeyHint="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Order number, name or phone" aria-label="Search orders" className="w-full border border-border bg-surface outline-none focus:border-accent dark:border-white/15 dark:bg-zinc-900" />
        </div>
        {!q ? (
          <p className={`px-1 text-[15px] ${SOFT}`}>Finds any order, old or new.</p>
        ) : found?.q !== q ? (
          waiting
        ) : found.rows.length === 0 ? (
          nothing(`No order matches "${q}".`)
        ) : (
          <ul className="space-y-3">{found.rows.map(card)}</ul>
        )}
      </div>
    );
  }

  const rows = lists[show];
  // Marketplace orders whose time to accept has passed: below, and not in the count.
  const late = show === "new" ? lists.late : [];
  const loading = !orders || (show === "done" && !done && !doneFailed);
  return (
    <div className="md:hidden">
      {show === "later" ? (
        <button type="button" onClick={() => go("prep")} className={`mb-3 flex min-h-12 w-full cursor-pointer items-center gap-1 text-start text-[19px] font-extrabold ${TITLE}`}>
          <ChevronLeft className="size-6 rtl:rotate-180" aria-hidden="true" />
          Scheduled for later
        </button>
      ) : (
        <div role="tablist" aria-label="Orders" className="mb-3 flex gap-1 rounded-2xl bg-[#E9ECEC] p-1 dark:bg-white/10">
          {TABS.map((t) => {
            const on = t.key === show;
            const n = count(t.key);
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => go(t.key)}
                className={`flex min-h-12 min-w-0 flex-1 basis-0 cursor-pointer items-center justify-center gap-1 rounded-xl text-[15px] font-bold transition-colors ${
                  on ? "bg-white text-text-primary shadow-[0_1px_3px_rgba(10,22,24,.12)] dark:bg-zinc-700 dark:text-zinc-50" : "text-text-secondary dark:text-zinc-300"
                }`}
              >
                {t.label}
                {n !== undefined && <span className={`text-[13px] tabular-nums ${on ? "text-accent-text dark:text-brand-mint" : ""}`}>{n > 99 ? "99+" : n}</span>}
              </button>
            );
          })}
        </div>
      )}
      {lists.later.length > 0 && (show === "new" || show === "prep") && (
        <button type="button" onClick={() => go("later")} className={`${CARD} mb-3 flex min-h-[60px] w-full cursor-pointer items-center gap-3 px-3.5 text-start active:bg-border-light dark:active:bg-white/5`}>
          <CalendarClock className="size-6 shrink-0 text-accent dark:text-brand-mint" strokeWidth={1.8} aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className={`block text-[15px] font-bold ${TITLE}`}>{lists.later.length} scheduled for later</span>
            <span className={`block truncate text-sm ${SOFT}`}>Next: {dueLabel(lists.later[0])}</span>
          </span>
          <ChevronRight className="size-5 shrink-0 text-text-faint rtl:rotate-180" aria-hidden="true" />
        </button>
      )}
      {limitsOn && show === "later" && (
        <Link href="/orders/schedule" className={`${CARD} mb-4 flex min-h-[60px] items-center gap-3 px-3.5 text-[15px] font-bold active:bg-border-light dark:active:bg-white/5 ${TITLE}`}>
          <CalendarDays className="size-6 shrink-0 text-accent dark:text-brand-mint" strokeWidth={1.8} aria-hidden="true" />
          <span className="flex-1">How full each day is</span>
          <ChevronRight className="size-5 shrink-0 text-text-faint rtl:rotate-180" aria-hidden="true" />
        </Link>
      )}
      {error && (!orders || show !== "done") ? (
        orders ? (
          <p role="alert" className="mb-3 rounded-xl bg-warning-bg px-3.5 py-2.5 text-sm font-semibold text-warning-text dark:bg-amber-500/15 dark:text-amber-300">
            No answer from the server. These are the last orders we had.
          </p>
        ) : (
          <div className={CARD}>
            <LoadFailed what="orders" onRetry={onRetry} />
          </div>
        )
      ) : null}
      {loading ? (
        !error && waiting
      ) : show === "done" && doneFailed && !done ? (
        <div className={CARD}>
          <LoadFailed what="delivered orders" onRetry={onRetry} />
        </div>
      ) : rows.length === 0 && late.length === 0 ? (
        nothing(show === "later" ? "Nothing is scheduled for another day." : TABS.find((t) => t.key === show)!.empty)
      ) : show === "later" ? (
        byDay(rows).map(([day, list]) => (
          <section key={day} className="mb-5">
            <h2 className={`mb-2 px-1 text-[15px] font-bold ${TITLE}`}>{day}</h2>
            <ul className="space-y-3">{list.map(card)}</ul>
          </section>
        ))
      ) : (
        <>
          {rows.length > 0 && <ul className="space-y-3">{rows.map(card)}</ul>}
          {late.length > 0 && (
            <section className={rows.length ? "mt-6" : ""}>
              <h2 className={`mb-2 px-1 text-[15px] font-bold ${TITLE}`}>Time to accept has passed ({late.length})</h2>
              <ul className="space-y-3">{late.map(card)}</ul>
            </section>
          )}
        </>
      )}
      {show === "done" && (
        <Link href="/orders/history" className="mt-3 flex min-h-12 items-center justify-center text-[15px] font-bold text-accent-text dark:text-brand-mint">
          See older orders
        </Link>
      )}
    </div>
  );
}

function byDay(orders: Order[]): [string, Order[]][] {
  const days = new Map<string, Order[]>();
  for (const o of orders) {
    const day = o.deliveryDate && !isDueToday(o.deliveryDate) ? dayLabel(o.deliveryDate) : "Today";
    days.set(day, [...(days.get(day) ?? []), o]);
  }
  return [...days];
}
