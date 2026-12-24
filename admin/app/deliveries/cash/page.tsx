"use client";

import { useCallback, useEffect, useState } from "react";
import { Banknote, Check } from "lucide-react";
import { rider } from "@/lib/api";
import { clockTime, dayName, isNoAnswer, joined, type RiderCash } from "@/lib/rider";
import { formatMoney } from "@/lib/money";
import { useShopCurrency } from "@/lib/useShopCurrency";
import Money from "@/components/Money";
import { useRider } from "@/components/rider/RiderProvider";
import { RiderFailed, RiderLoading } from "@/components/rider/RiderState";
import { Amounts, CARD, EmptyCard, InkCard, RiderScreen, SOFT, TITLE } from "@/components/rider/parts";

const row = "flex min-h-[66px] items-center justify-between gap-3 px-4 py-3";

export default function CashPage() {
  const { me, queue } = useRider();
  // Taken with no signal: with the rider already, not counted by the shop yet.
  const unsent = queue.steps.flatMap((s) => (s.kind === "deliver" && !s.sent && s.cash && Number(s.cash.amount) > 0 ? [{ id: s.id, label: s.label, ...s.cash }] : []));
  const currency = useShopCurrency();
  const [cash, setCash] = useState<RiderCash | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const timezone = me?.timezone ?? "Asia/Dubai";

  const load = useCallback(() => {
    return rider
      .cash()
      .then((c) => {
        setCash(c);
        setFailed(null);
      })
      .catch((err) => setFailed(isNoAnswer(err) ? "No connection" : err instanceof Error ? err.message : "Something went wrong"));
  }, []);
  useEffect(() => {
    void load();
    const back = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [load, unsent.length]);

  const deliveries = cash?.held.reduce((n, h) => n + h.deliveries, 0) ?? 0;
  return (
    <RiderScreen>
      <h1 className={`px-1 text-[25px] font-extrabold leading-tight tracking-[-0.02em] ${TITLE}`}>Cash</h1>
      {unsent.length > 0 && (
        <section className="mt-4">
          <h2 className={`px-1 text-[17px] font-bold ${TITLE}`}>With you, not sent yet</h2>
          <ul className={`${CARD} mt-3 divide-y divide-border-light dark:divide-white/10`}>
            {unsent.map((o) => (
              <li key={o.id} className={row}>
                <span className="min-w-0">
                  <span className={`block truncate text-base font-bold ${TITLE}`}>{o.label}</span>
                  <span className="block text-sm font-semibold text-warning-text dark:text-amber-300">Counted below as soon as there is a signal</span>
                </span>
                <span className={`shrink-0 text-[17px] font-bold ${TITLE}`}>
                  <Money amount={o.amount} currency={o.currency} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!cash ? (
        <div className="mt-4">{failed ? <RiderFailed text={failed} onRetry={() => void load()} /> : <RiderLoading tall />}</div>
      ) : (
        <>
          <div className="mt-4">
            <InkCard>
              <p className="text-[15px] text-white/70">Cash with you</p>
              <p className="mt-1 text-[34px] font-extrabold leading-tight tracking-[-0.03em] tabular-nums">
                <Amounts held={cash.held} currency={currency} />
              </p>
              <p className="mt-2 text-[15px] text-white/70">
                {deliveries ? `From ${deliveries} ${deliveries === 1 ? "delivery" : "deliveries"}. The shop confirms it when you hand it in` : "Cash you collect is counted here"}
              </p>
            </InkCard>
          </div>
          {cash.orders.length > 0 && (
            <section className="mt-6">
              <h2 className={`px-1 text-[17px] font-bold ${TITLE}`}>To hand in</h2>
              <ul className={`${CARD} mt-3 divide-y divide-border-light dark:divide-white/10`}>
                {cash.orders.map((o) => (
                  <li key={o.id} className={row}>
                    <span className="min-w-0">
                      <span className={`block truncate text-base font-bold ${TITLE}`}>{o.area ?? `Order #${o.orderNumber}`}</span>
                      <span className={`block text-sm ${SOFT}`}>{joined([`#${o.orderNumber}`, o.deliveredAt && clockTime(o.deliveredAt, timezone)])}</span>
                    </span>
                    <span className={`shrink-0 text-[17px] font-bold ${TITLE}`}>
                      <Money amount={o.amount} currency={o.currency} />
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="mt-6">
            <h2 className={`px-1 text-[17px] font-bold ${TITLE}`}>Handed in</h2>
            {cash.handovers.length ? (
              <ul className={`${CARD} mt-3 divide-y divide-border-light dark:divide-white/10`}>
                {cash.handovers.map((h) => {
                  const even = Number(h.expected) === Number(h.received);
                  return (
                    <li key={h.id} className={row}>
                      <span className="min-w-0">
                        <span className={`flex items-center gap-1.5 text-base font-bold ${TITLE}`}>
                          {even && <Check className="size-4 text-success" strokeWidth={2.6} aria-hidden="true" />}
                          {dayName(h.createdAt, timezone)}
                        </span>
                        <span className={`block text-sm ${even ? SOFT : "font-semibold text-warning-text dark:text-amber-300"}`}>
                          {even ? "Received by the shop" : `Expected ${formatMoney(h.expected, h.currency)}`}
                        </span>
                        {h.note && <span className={`block text-sm ${SOFT}`}>{h.note}</span>}
                      </span>
                      <span className={`shrink-0 text-[17px] font-bold ${TITLE}`}>
                        <Money amount={h.received} currency={h.currency} />
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="mt-3">
                <EmptyCard icon={Banknote} title="Nothing handed in yet" text="Each time the shop takes your cash, it shows here" />
              </div>
            )}
          </section>
        </>
      )}
    </RiderScreen>
  );
}
