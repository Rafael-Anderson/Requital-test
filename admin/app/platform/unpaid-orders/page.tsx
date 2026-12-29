"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, CircleCheck } from "lucide-react";
import Money from "@/components/Money";
import ShopName from "@/components/platform/ShopName";
import { startImpersonation } from "@/lib/impersonation";
import { listUnpaidOrders, type UnpaidOrder } from "@/lib/platform-api";

const STATUS: Record<string, string> = {
  preparing: "Being prepared",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
};
const METHOD: Record<string, string> = { card_online: "Card online", paypal: "PayPal", tabby: "Tabby", tamara: "Tamara" };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const hostOf = (url: string) => new URL(url).host;

function Order({ order, onOpen }: { order: UnpaidOrder; onOpen: () => void }) {
  return (
    <li className="flex flex-col gap-3 border-t border-slate-800 py-4 first:border-t-0 md:flex-row md:items-center md:justify-between md:gap-6">
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-3 text-[15px] font-semibold text-slate-100">
          Order #{order.number}
          <Money amount={order.due} currency={order.currency} />
          <span className="text-sm font-normal text-slate-300">{STATUS[order.status] ?? order.status}</span>
        </p>
        <p className="mt-0.5 text-sm text-slate-400">
          Placed {day(order.createdAt)}
          {order.deliveryDate ? `, for ${day(order.deliveryDate)}` : ""}. {order.kind === "online" ? (METHOD[order.method ?? ""] ?? "Pay link") : "No way to pay was noted"}.
        </p>
        {order.reason && <p className="mt-0.5 text-sm text-slate-300 [overflow-wrap:anywhere]">Staff went on: {order.reason}</p>}
      </div>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open order ${order.number} of ${order.shopName}`}
        className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-700 px-4 text-sm font-semibold text-slate-200 hover:bg-slate-800"
      >
        Open the order
        <ArrowRight aria-hidden className="h-4 w-4" />
      </button>
    </li>
  );
}

function Group({ title, text, orders, onOpen }: { title: string; text: string; orders: UnpaidOrder[]; onOpen: (o: UnpaidOrder) => void }) {
  const shops = useMemo(() => {
    const by = new Map<number, UnpaidOrder[]>();
    for (const o of orders) by.set(o.shopId, [...(by.get(o.shopId) ?? []), o]);
    return [...by.values()];
  }, [orders]);
  if (!orders.length) return null;
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-base font-bold text-slate-100">{title}</h2>
        <p className="mt-0.5 text-sm text-slate-400">{text}</p>
      </div>
      {shops.map((list) => (
        <div key={list[0].shopId} className="rounded-2xl border border-slate-800 bg-platform-surface px-4 py-4 md:px-5">
          <ShopName id={list[0].shopId} name={list[0].shopName} address={hostOf(list[0].shopAddress)} />
          <ul className="mt-2">
            {list.map((o) => (
              <Order key={o.id} order={o} onOpen={() => onOpen(o)} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

export default function UnpaidOrdersPage() {
  const [answer, setAnswer] = useState<{ orders: UnpaidOrder[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setAnswer(await listUnpaidOrders());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first load
    void load();
  }, [load]);

  const open = async (o: UnpaidOrder) => {
    setNote(null);
    try {
      await startImpersonation(o.shopId, `/orders/${o.id}`);
    } catch {
      setNote("The shop could not be opened. Try again.");
    }
  };
  const orders = answer?.orders ?? [];

  return (
    <div className="mx-auto w-full space-y-5 lg:w-2/3">
      <div>
        <h1 className="text-xl font-bold text-slate-100">Unpaid orders</h1>
        <p className="mt-1 text-sm text-slate-400">
          Orders that are being prepared or were delivered, and have no payment. Money still to be collected at the door is not here. Looking changes nothing.
        </p>
      </div>
      {failed && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          The orders did not load.
          <button type="button" onClick={() => void load()} className="min-h-11 rounded-xl border border-red-500/40 px-4 font-semibold">
            Try again
          </button>
        </div>
      )}
      {note && (
        <p role="alert" className="text-sm text-red-300">
          {note}
        </p>
      )}
      {!answer && !failed && (
        <div aria-busy="true" aria-label="Loading" className="h-96 animate-pulse rounded-2xl bg-platform-surface motion-reduce:animate-none" />
      )}
      {answer && !orders.length && (
        <p className="flex items-center gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-4 text-sm font-semibold text-emerald-300">
          <CircleCheck aria-hidden className="h-5 w-5" />
          Every order that was prepared or delivered is paid, or is paid at the door.
        </p>
      )}
      <Group
        title="Should have been paid online"
        text="The shopper chose to pay online, or got a pay link, and the money never came."
        orders={orders.filter((o) => o.kind === "online")}
        onOpen={(o) => void open(o)}
      />
      <Group
        title="Nobody noted how it is paid"
        text="Mostly orders staff entered by hand. The shop may have the money already."
        orders={orders.filter((o) => o.kind === "unknown")}
        onOpen={(o) => void open(o)}
      />
      {answer?.more && <p className="text-sm text-slate-400">Only the newest 300 are shown.</p>}
    </div>
  );
}
