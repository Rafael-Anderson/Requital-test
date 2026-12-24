"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, PackageCheck, Undo2, X } from "lucide-react";
import { rider } from "@/lib/api";
import { clockTime, dayName, failureText, isNoAnswer, joined, type RiderHistoryItem } from "@/lib/rider";
import Money from "@/components/Money";
import { useRider } from "@/components/rider/RiderProvider";
import OrderRow, { UnconfirmedRow } from "@/components/rider/OrderRow";
import { RiderFailed, RiderLoading } from "@/components/rider/RiderState";
import { CARD, EmptyCard, PLAIN, RiderScreen, SOFT, TITLE } from "@/components/rider/parts";

function HistoryRow({ item, timezone }: { item: RiderHistoryItem; timezone: string }) {
  const done = item.status === "delivered";
  const Icon = done ? Check : item.reason === "handed_back" ? Undo2 : X;
  return (
    <li className="flex min-h-[70px] items-center gap-3 px-3.5 py-3">
      <span className={`flex size-10 shrink-0 items-center justify-center rounded-full ${done ? "bg-accent-tint text-accent dark:bg-accent/20 dark:text-brand-mint" : "bg-danger-bg text-danger-text dark:bg-red-500/15 dark:text-red-300"}`}>
        <Icon className="size-5" strokeWidth={2.2} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-base font-bold ${TITLE}`}>{item.area ?? `Order #${item.orderNumber}`}</span>
        <span className={`block text-sm ${SOFT}`}>{joined([`#${item.orderNumber}`, item.closedAt && clockTime(item.closedAt, timezone, new Date(item.closedAt)), done ? "delivered" : failureText(item.reason)])}</span>
      </span>
      {item.cash && (
        <span className="shrink-0 text-end">
          <span className={`block text-base font-bold ${TITLE}`}>
            <Money amount={item.cash.amount} currency={item.cash.currency} />
          </span>
          {item.cashHeld !== null && <span className={`block text-[13px] ${SOFT}`}>{item.cashHeld ? "With you" : "Handed in"}</span>}
        </span>
      )}
    </li>
  );
}

function History({ timezone }: { timezone: string }) {
  const [items, setItems] = useState<RiderHistoryItem[] | null>(null);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const load = useCallback((n: number) => {
    return rider
      .history(n)
      .then((r) => {
        setItems((old) => (n === 1 || !old ? r.items : [...old, ...r.items.filter((x) => !old.some((o) => o.id === x.id))]));
        setMore(r.more);
        setPage(n);
        setFailed(null);
      })
      .catch((err) => setFailed(isNoAnswer(err) ? "No connection" : err instanceof Error ? err.message : "Something went wrong"));
  }, []);
  useEffect(() => {
    void load(1);
  }, [load]);

  if (!items) return failed ? <RiderFailed text={failed} onRetry={() => void load(1)} /> : <RiderLoading rows={4} />;
  if (!items.length) return <EmptyCard icon={PackageCheck} title="No deliveries yet" text="Finished deliveries are listed here" />;
  const days: [string, RiderHistoryItem[]][] = [];
  for (const item of items) {
    const day = item.closedAt ? dayName(item.closedAt, timezone) : "Earlier";
    const last = days[days.length - 1];
    if (last?.[0] === day) last[1].push(item);
    else days.push([day, [item]]);
  }
  return (
    <div className="space-y-5">
      {days.map(([day, list]) => (
        <section key={day}>
          <h2 className={`mb-2 text-[15px] font-bold ${SOFT}`}>{day}</h2>
          <ul className={`${CARD} divide-y divide-border-light dark:divide-white/10`}>
            {list.map((item) => (
              <HistoryRow key={item.id} item={item} timezone={timezone} />
            ))}
          </ul>
        </section>
      ))}
      {failed && <p className="text-center text-sm font-semibold text-danger-text dark:text-red-300">{failed}</p>}
      {more && (
        <button type="button" className={PLAIN} onClick={() => void load(page + 1)}>
          Show more
        </button>
      )}
    </div>
  );
}

export default function MyOrdersPage() {
  const { me, orders, queue, failed, refresh } = useRider();
  const unconfirmed = queue.steps.filter((s) => s.kind === "accept" && !s.sent);
  const open = orders?.filter((o) => !o.done).length ?? 0;
  const [tab, setTab] = useState<"todo" | "done">("todo");
  const tabClass = (on: boolean) =>
    `flex h-11 flex-1 cursor-pointer items-center justify-center rounded-[12px] text-[15px] font-bold transition-colors ${on ? `bg-white shadow-sm dark:bg-zinc-700 ${TITLE}` : SOFT}`;
  return (
    <RiderScreen>
      <h1 className={`px-1 text-[25px] font-extrabold leading-tight tracking-[-0.02em] ${TITLE}`}>My orders</h1>
      <div role="tablist" aria-label="My orders" className="mb-4 mt-4 flex gap-1 rounded-[15px] bg-[#e9eceb] p-1 dark:bg-zinc-900">
        <button type="button" role="tab" aria-selected={tab === "todo"} className={tabClass(tab === "todo")} onClick={() => setTab("todo")}>
          To do{open ? ` (${open})` : ""}
        </button>
        <button type="button" role="tab" aria-selected={tab === "done"} className={tabClass(tab === "done")} onClick={() => setTab("done")}>
          Done
        </button>
      </div>
      {!me || !orders ? (
        failed ? (
          <RiderFailed text={failed} onRetry={refresh} />
        ) : (
          <RiderLoading />
        )
      ) : tab === "done" ? (
        <History timezone={me.timezone} />
      ) : orders.length + unconfirmed.length ? (
        <ul className="space-y-3.5">
          {unconfirmed.map((s) => (
            <li key={`a${s.id}`}>
              <UnconfirmedRow step={s} />
            </li>
          ))}
          {orders.map((o) => (
            <li key={o.id}>
              <OrderRow order={o} timezone={me.timezone} />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyCard icon={PackageCheck} title="Nothing to deliver" text={me.isOnline ? "New orders show here once you accept them" : "Go online to get orders"} />
      )}
    </RiderScreen>
  );
}
