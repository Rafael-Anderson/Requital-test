"use client";

import { useEffect, useRef, useState } from "react";
import { Banknote, Bell, Clock, CloudUpload, Package, Store, VolumeX, type LucideIcon } from "lucide-react";
import { ApiError, rider } from "@/lib/api";
import { clockTime, DECLINE_REASONS, keepTrying } from "@/lib/rider";
import { clock } from "@/lib/riders";
import { buzz, LINK_OPENED } from "@/lib/native";
import { OFFER_OVER } from "@/lib/rider-queue";
import { stopRinging } from "@/lib/ring";
import { useGo } from "@/lib/useGo";
import { useIsApp } from "@/lib/useIsApp";
import Money from "@/components/Money";
import Spinner from "@/components/ui/Spinner";
import { useRider, type LiveOffer } from "@/components/rider/RiderProvider";
import ReasonSheet from "@/components/rider/ReasonSheet";
import { useRouteMap } from "@/components/rider/RouteMap";
import { MAIN, SOFT, TILE, TITLE } from "@/components/rider/parts";

function useSecondsLeft(endsAt: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  return Math.max(0, (endsAt - now) / 1000);
}

function Tile({ icon: Icon, value, label, cash }: { icon: LucideIcon; value: React.ReactNode; label: string; cash?: boolean }) {
  return (
    <div className={`min-w-0 rounded-[14px] p-3 ${cash ? "bg-warning-bg dark:bg-amber-500/15" : "bg-page dark:bg-white/5"}`}>
      <Icon className={`size-5 ${cash ? "text-warning-text dark:text-amber-300" : "text-accent dark:text-brand-mint"}`} strokeWidth={1.8} aria-hidden="true" />
      <p className={`mt-2 truncate text-[17px] font-bold ${TITLE}`}>{value}</p>
      <p className={`truncate text-[13px] ${SOFT}`}>{label}</p>
    </div>
  );
}

// Over everything while an order waits for an answer. The first to accept has
// it; for everybody else it leaves with the next poll.
export default function OfferScreen() {
  const { offers, dropOffer } = useRider();
  // Held while an answer is on its way, so a poll cannot pull it away first.
  const [held, setHeld] = useState<LiveOffer | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [wanted, setWanted] = useState<number | null>(null);
  // An alert was tapped: the order it was about comes first.
  useEffect(() => {
    let live = true;
    const look = () => {
      const url = new URL(window.location.href);
      const id = Number(url.searchParams.get("offer"));
      if (!id) return;
      url.searchParams.delete("offer");
      window.history.replaceState(null, "", url.pathname + url.search);
      rider
        .offers()
        .then((r) => {
          if (!live) return;
          if (r.offers.some((o) => o.id === id)) setWanted(id);
          else setOver("This order is no longer on offer");
        })
        .catch(() => undefined);
    };
    look();
    window.addEventListener(LINK_OPENED, look);
    return () => {
      live = false;
      window.removeEventListener(LINK_OPENED, look);
    };
  }, []);
  const offer = held ?? offers.find((o) => o.id === wanted) ?? offers[0] ?? null;

  if (over === UNCONFIRMED) return <UnconfirmedScreen onClose={() => setOver(null)} />;
  if (over) return <OverScreen text={over} onClose={() => setOver(null)} />;
  if (!offer) return null;
  return (
    <Offer
      key={offer.id}
      offer={offer}
      more={offers.filter((o) => o.id !== offer.id).length}
      onHold={(on) => setHeld(on ? offer : null)}
      onDone={(text) => {
        dropOffer(offer.id);
        setHeld(null);
        if (text) setOver(text);
      }}
    />
  );
}

// Accepted with no signal: the answer waits on the phone, and nothing is promised.
const UNCONFIRMED = "unconfirmed";
function UnconfirmedScreen({ onClose }: { onClose: () => void }) {
  return (
    <div role="alertdialog" aria-labelledby="unconfirmed" className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-page px-6 text-center dark:bg-zinc-950">
      <span className={`${TILE} size-[72px] rounded-full`}>
        <CloudUpload className="size-9" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <h1 id="unconfirmed" className={`mt-5 text-[28px] font-extrabold tracking-[-0.02em] ${TITLE}`}>
        Not confirmed yet
      </h1>
      <p className={`mt-2 max-w-xs text-base ${SOFT}`}>Your phone got no answer. It sends your yes again by itself as soon as there is a signal. The order is yours only when this phone tells you so.</p>
      <button type="button" onClick={onClose} className={`${MAIN} mt-8 max-w-xs`}>
        OK
      </button>
    </div>
  );
}

function OverScreen({ text, onClose }: { text: string; onClose: () => void }) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const id = setTimeout(() => close.current(), 3500);
    return () => clearTimeout(id);
  }, []);
  return (
    <div role="alertdialog" aria-label={text} className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-page px-6 text-center dark:bg-zinc-950">
      <p className={`text-[28px] font-extrabold tracking-[-0.02em] ${TITLE}`}>{text}</p>
      <p className={`mt-2 text-base ${SOFT}`}>The next one rings as soon as it comes in</p>
      <button type="button" onClick={onClose} className={`${MAIN} mt-8 max-w-xs`}>
        OK
      </button>
    </div>
  );
}

function Offer({ offer, more, onHold, onDone }: { offer: LiveOffer; more: number; onHold: (on: boolean) => void; onDone: (text?: string) => void }) {
  const { me, soundOn, refresh, queue } = useRider();
  const app = useIsApp();
  const go = useGo();
  const left = useSecondsLeft(offer.endsAt);
  const { box, state: map } = useRouteMap(offer.branch.pin, offer.areaPin, false);
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const screen = useRef<HTMLDivElement>(null);
  useEffect(() => {
    screen.current?.focus({ preventScroll: true });
  }, []);

  async function answer(kind: "accept" | "decline", reason?: string) {
    setBusy(kind);
    setProblem(null);
    onHold(true);
    stopRinging();
    try {
      if (kind === "accept") {
        const said = app ? await queue.put(offer.area ?? "New order", { kind: "accept", offerId: offer.id }) : await keepTrying(() => rider.accept(offer.id), () => setRetrying(true));
        if ("is" in said && said.is === "waiting") return onDone(UNCONFIRMED);
        buzz();
        const { stopId } = said as { stopId?: number | null };
        await refresh();
        onDone();
        go(stopId ? `/deliveries/orders/${stopId}` : "/deliveries/orders");
      } else {
        await keepTrying(() => rider.decline(offer.id, reason), () => setRetrying(true));
        onDone();
      }
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined;
      if (code && OFFER_OVER[code]) return onDone(OFFER_OVER[code]);
      if (err instanceof ApiError && err.status === 404) return onDone(OFFER_OVER.cancelled);
      setProblem(err instanceof Error ? err.message : "That did not work. Try again");
      // From here the clock and the next poll decide.
      onHold(false);
      setAsking(false);
    } finally {
      setBusy(null);
      setRetrying(false);
    }
  }

  const area = offer.area ?? "New delivery";
  return (
    <div ref={screen} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`New order, ${area}`} className="outline-none fixed inset-0 z-40 flex justify-center overflow-y-auto bg-white dark:bg-zinc-900">
      <div className="relative flex min-h-full w-full max-w-md flex-col">
        {map !== "none" && (
          <div className="relative max-h-[46dvh] flex-[4_1_200px] bg-[#e9eceb] dark:bg-[#14201f]">
            <div ref={box} className="absolute inset-0" aria-hidden="true" />
          </div>
        )}
        <div className={`flex flex-wrap items-center gap-2 px-4 ${map === "none" ? "pt-[max(1rem,env(safe-area-inset-top))]" : "absolute inset-x-0 top-[max(1rem,env(safe-area-inset-top))]"}`}>
          <span className="inline-flex h-11 items-center gap-2 rounded-full bg-brand-ink px-4 text-base font-semibold text-white">
            <Bell className="size-[18px] text-brand-mint" aria-hidden="true" />
            New order{more > 0 ? `, ${more} more waiting` : ""}
          </span>
          {!soundOn && (
            <span className="inline-flex h-11 items-center gap-2 rounded-full bg-warning-bg px-4 text-sm font-semibold text-warning-text">
              <VolumeX className="size-[18px]" aria-hidden="true" />
              Tap to turn on sound
            </span>
          )}
        </div>
        <div className={`relative flex flex-col px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-6 ${map === "none" ? "flex-1" : "-mt-6 grow rounded-t-[28px] bg-white dark:bg-zinc-900"}`}>
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h1 className={`line-clamp-2 text-[31px] font-extrabold leading-[1.1] tracking-[-0.03em] ${TITLE}`}>{area}</h1>
              <p className={`mt-1.5 text-base ${SOFT}`}>
                {offer.distanceKm !== null ? `${offer.distanceKm} km from ${offer.branch.name}` : `From ${offer.branch.name}`}
              </p>
            </div>
            <div className="shrink-0 text-end" role="timer" aria-label={`${Math.ceil(left)} seconds left`}>
              <p className={`text-[31px] font-extrabold leading-[1.1] tabular-nums tracking-[-0.03em] ${left <= 10 ? "text-danger-text dark:text-red-400" : "text-accent dark:text-brand-mint"}`}>{clock(Math.ceil(left))}</p>
              <p className={`mt-1.5 text-sm ${SOFT}`}>left</p>
            </div>
          </div>
          <div className="mt-4 h-[7px] overflow-hidden rounded-full bg-accent-tint dark:bg-white/10" aria-hidden="true">
            <div
              className={`h-full origin-left rounded-full transition-transform duration-300 ease-linear rtl:origin-right ${left <= 10 ? "bg-danger-text dark:bg-red-400" : "bg-accent dark:bg-brand-mint"}`}
              style={{ transform: `scaleX(${Math.min(1, left / Math.max(1, offer.acceptSeconds))})` }}
            />
          </div>
          <div className="mt-5 grid grid-cols-3 gap-2.5">
            {offer.cash ? (
              <Tile icon={Banknote} cash value={<Money amount={offer.cash.amount} currency={offer.cash.currency} />} label="To collect" />
            ) : (
              <Tile icon={Banknote} value="Paid" label="Nothing to collect" />
            )}
            <Tile icon={Package} value={`${offer.items} ${offer.items === 1 ? "item" : "items"}`} label={offer.itemName ?? "To deliver"} />
            {offer.latestAt ? (
              <Tile icon={Clock} value={clockTime(offer.latestAt, me?.timezone ?? "Asia/Dubai")} label="Latest" />
            ) : (
              <Tile icon={Clock} value="Now" label="No set time" />
            )}
          </div>
          <p className={`mt-4 text-center text-[15px] ${SOFT}`}>You see the customer&apos;s details after you accept</p>
          {map === "none" && (
            <div className="flex min-h-10 flex-1 items-center justify-center py-6" aria-hidden="true">
              <span className="flex size-28 items-center justify-center rounded-full bg-accent-tint text-accent dark:bg-accent/20 dark:text-brand-mint">
                <Store className="size-12" strokeWidth={1.5} />
              </span>
            </div>
          )}
          {problem && (
            <p role="alert" className="mt-3 rounded-[14px] bg-danger-bg px-4 py-3 text-center text-[15px] font-semibold text-danger-text dark:bg-red-500/15 dark:text-red-300">
              {problem}
            </p>
          )}
          <div className="mt-auto" />
          <button type="button" disabled={busy !== null || left === 0} onClick={() => void answer("accept")} className={`${MAIN} mt-6 min-h-[66px] text-xl`}>
            {busy === "accept" ? <Spinner /> : null}
            {busy === "accept" ? (retrying ? "No connection, trying again" : "Accepting") : "Accept"}
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => (offer.reasonRequired ? setAsking(true) : void answer("decline"))}
            className={`mt-4 min-h-12 w-full cursor-pointer rounded-[14px] text-base font-semibold ${SOFT} disabled:opacity-50`}
          >
            {busy === "decline" ? "Declining" : "Decline"}
          </button>
        </div>
      </div>
      {asking && (
        <ReasonSheet title="Why can you not take it?" reasons={DECLINE_REASONS} action="Decline" busy={busy !== null} onClose={() => setAsking(false)} onPick={(reason) => void answer("decline", reason)} />
      )}
    </div>
  );
}
