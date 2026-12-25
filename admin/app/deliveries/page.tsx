"use client";

import { useState } from "react";
import { Moon, Radio } from "lucide-react";
import { andList, joined } from "@/lib/rider";
import { useShopCurrency } from "@/lib/useShopCurrency";
import { useToast } from "@/components/ui/Toast";
import { useRider } from "@/components/rider/RiderProvider";
import OrderRow, { UnconfirmedRow } from "@/components/rider/OrderRow";
import { SharingLine } from "@/components/rider/PlaceSharing";
import { PushCard } from "@/components/rider/PushCard";
import { RiderFailed, RiderLoading } from "@/components/rider/RiderState";
import { Amounts, EmptyCard, InkCard, MAIN, RiderScreen, SOFT, TITLE } from "@/components/rider/parts";

const FIRST = 3;

export default function TodayPage() {
  const { me, orders, queue, failed, savedAt, soundOn, refresh, setOnline } = useRider();
  const currency = useShopCurrency();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  if (!me || !orders) {
    return <RiderScreen>{failed ? <RiderFailed text={failed} onRetry={refresh} /> : <RiderLoading tall />}</RiderScreen>;
  }

  async function goOnline() {
    setBusy(true);
    try {
      await setOnline(true);
    } catch (err) {
      toast(err instanceof Error ? err.message : "That did not work. Try again", "error");
    } finally {
      setBusy(false);
    }
  }

  const figure = "text-[23px] font-extrabold leading-tight tracking-[-0.02em] tabular-nums";
  const label = "mt-0.5 text-[13.5px] text-white/70";
  // What is already in the bag comes before what still has to be fetched.
  const open = orders.filter((o) => !o.done);
  const unconfirmed = queue.steps.filter((s) => s.kind === "accept" && !s.sent);
  const unsent = orders.filter((o) => o.done);
  const next = [...open].sort((a, b) => Number(b.pickedUp) - Number(a.pickedUp) || (a.latestAt ?? "9").localeCompare(b.latestAt ?? "9"));
  return (
    <RiderScreen>
      <h1 className={`px-1 text-[25px] font-extrabold leading-tight tracking-[-0.02em] ${TITLE}`}>Hi {me.name.split(" ")[0]}</h1>
      <p className={`mt-1 px-1 text-[15px] ${SOFT}`}>{joined([andList(me.outlets.map((o) => o.name), 2), me.areas.length > 0 && andList(me.areas)])}</p>
      <div className="mt-4">
        <InkCard>
          <dl className="grid grid-cols-[1fr_1fr_1.5fr] gap-3">
            <div className="flex flex-col-reverse justify-end">
              <dt className={label}>Delivered</dt>
              <dd className={figure}>{me.deliveredToday}</dd>
            </div>
            <div className="flex flex-col-reverse justify-end">
              <dt className={label}>To do</dt>
              <dd className={figure}>{open.length}</dd>
            </div>
            <div className="flex flex-col-reverse justify-end">
              <dt className={label}>Cash with you</dt>
              <dd className={figure}>
                <Amounts held={me.cashHeld} currency={currency} />
              </dd>
            </div>
          </dl>
        </InkCard>
      </div>
      <SharingLine />
      <PushCard />
      {unconfirmed.length + unsent.length > 0 && (
        <section className="mt-5">
          <h2 className={`px-1 text-[17px] font-bold ${TITLE}`}>Waiting to be sent</h2>
          <ul className="mt-3 space-y-3.5">
            {unconfirmed.map((s) => (
              <li key={`a${s.id}`}>
                <UnconfirmedRow step={s} />
              </li>
            ))}
            {unsent.map((o) => (
              <li key={o.id}>
                <OrderRow order={o} timezone={me.timezone} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {next.length > 0 && (
        <section className="mt-5">
          <h2 className={`px-1 text-[17px] font-bold ${TITLE}`}>Next up</h2>
          <ul className="mt-3 space-y-3.5">
            {next.slice(0, FIRST).map((o) => (
              <li key={o.id}>
                <OrderRow order={o} timezone={me.timezone} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="mt-4">
        {savedAt !== null ? (
          <EmptyCard icon={Radio} title="No new orders without a signal" text="They come in as soon as your phone is connected" />
        ) : me.isOnline ? (
          <EmptyCard icon={Radio} title="Waiting for new orders" text={soundOn ? "Your phone rings when one comes in" : "Tap once so your phone can ring"} />
        ) : (
          <EmptyCard icon={Moon} title="You are offline" text="New orders do not come to you now">
            <button type="button" disabled={busy} onClick={goOnline} className={`${MAIN} mt-5`}>
              Go online
            </button>
          </EmptyCard>
        )}
      </div>
    </RiderScreen>
  );
}
