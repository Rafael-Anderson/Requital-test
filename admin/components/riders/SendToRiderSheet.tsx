"use client";

import { useEffect, useState } from "react";
import { Check, MapPin, Minus, Plus, Radio, User, Zap, type LucideIcon } from "lucide-react";
import { getSliderStatus, riderOrderAction, sendToRider } from "@/lib/api";
import { riderCount, type RiderState, type SendMode } from "@/lib/riders";
import { useRiderState } from "@/lib/useRiders";
import Sheet from "@/components/ui/Sheet";
import Skeleton from "@/components/ui/Skeleton";
import Spinner from "@/components/ui/Spinner";
import LoadFailed from "@/components/ui/LoadFailed";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import RiderAvatars from "@/components/riders/RiderAvatars";
import OfferProgress from "@/components/riders/OfferProgress";

type Choice = SendMode | "slider";
const STEP = 15;

const MAIN = "flex h-[50px] w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-accent text-base font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40";
const PLAIN = "flex h-12 w-full cursor-pointer items-center justify-center rounded-[14px] border border-border text-[15px] font-semibold text-text-primary transition-colors hover:bg-page disabled:opacity-40 dark:border-white/15 dark:text-zinc-100 dark:hover:bg-white/10";

// How an order gets to one of the shop's riders (or to Slider), and what is
// happening with it now. docs/reference/order-offers.md.
export default function SendToRiderSheet({
  orderId,
  onClose,
  onChanged,
  onSlider,
}: {
  orderId: number;
  onClose: () => void;
  onChanged: () => void;
  // Opens the Slider booking for this order; left out = no Slider choice.
  onSlider?: () => void;
}) {
  const { state, error, refresh, setState } = useRiderState(orderId, true);
  const [picking, setPicking] = useState<Choice | null>(null);
  const [chosen, setChosen] = useState<number[]>([]);
  const [seconds, setSeconds] = useState<number | null>(null);
  // Staff asked to send it to somebody else while it is out.
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [slider, setSlider] = useState(false);

  useEffect(() => {
    if (!onSlider) return;
    getSliderStatus()
      .then((s) => setSlider(s.status === "connected"))
      .catch(() => {});
  }, [onSlider]);

  if (!state) {
    return (
      <Sheet title="Send to a rider" onClose={onClose}>
        {error ? (
          <LoadFailed what="the riders" onRetry={refresh} />
        ) : (
          <div className="space-y-2.5 pb-6" aria-label="Loading">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[68px] w-full rounded-2xl" />
            ))}
          </div>
        )}
      </Sheet>
    );
  }

  const online = state.riders.filter((r) => r.isOnline);
  const live = state.offer && ["open", "waiting"].includes(state.offer.status) ? state.offer : null;
  const out = !!live || !!state.assigned;
  const choice: Choice = picking ?? state.settings.defaultMode;
  const time = seconds ?? state.settings.acceptSeconds;
  const subtitle = `#${state.orderNumber}${state.area ? ` to ${state.area}` : ""}${state.distanceKm !== null ? `, ${state.distanceKm} km` : ""}`;

  async function run(work: () => Promise<RiderState>, close: boolean) {
    setBusy(true);
    setProblem(null);
    try {
      setState(await work());
      setChanging(false);
      onChanged();
      if (close) onClose();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "That did not work. Try again");
      void refresh();
    } finally {
      setBusy(false);
    }
  }

  const send = () => {
    if (choice === "slider") {
      onClose();
      onSlider?.();
      return;
    }
    void run(
      () =>
        sendToRider({
          orderId,
          mode: choice,
          driverIds: choice === "direct" ? chosen : undefined,
          acceptSeconds: time,
          replace: out,
          // Staff see "at the limit" beside the name and chose them anyway.
          overLimit: choice === "direct",
        }),
      choice === "direct" && chosen.length === 1,
    );
  };

  if (out && !changing) {
    return (
      <Sheet
        title={state.assigned ? (state.assigned.pickedUp ? "On the way" : "A rider has it") : live!.status === "waiting" ? "Sends by itself" : "Offered to riders"}
        subtitle={subtitle}
        onClose={onClose}
        footer={
          <div className="space-y-2.5">
            {problem && <InlineErrorMessage>{problem}</InlineErrorMessage>}
            <button type="button" className={MAIN} disabled={busy} onClick={() => setChanging(true)}>
              {live?.status === "waiting" ? "Send now" : "Send to someone else"}
            </button>
            <button
              type="button"
              className={PLAIN}
              disabled={busy}
              onClick={() => run(() => riderOrderAction(orderId, state.assigned ? "take-back" : "cancel"), false)}
            >
              {state.assigned ? "Take it back" : live!.status === "waiting" ? "Do not send" : "Cancel the offer"}
            </button>
          </div>
        }
      >
        <div className="rounded-2xl border border-border p-4 dark:border-white/10" aria-live="polite">
          {state.assigned ? (
            <div className="flex items-center gap-3">
              <RiderAvatars names={[state.assigned.name]} />
              <div className="min-w-0">
                <p className="truncate font-semibold text-text-primary dark:text-zinc-100">{state.assigned.name}</p>
                <p className="text-sm text-text-muted dark:text-zinc-400">{state.assigned.pickedUp ? "Picked up, on the way" : "Not picked up yet"}</p>
              </div>
            </div>
          ) : live!.status === "waiting" ? (
            <p className="text-sm text-text-secondary dark:text-zinc-300">
              Goes to your riders {live!.sendAt ? new Date(live!.sendAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) : "soon"}.
            </p>
          ) : (
            <OfferProgress offer={live!} />
          )}
        </div>
      </Sheet>
    );
  }

  const targets = choice === "all" ? state.counts.all : choice === "area" ? state.counts.area : chosen.length;
  const straight = !state.settings.acceptEnabled || (choice === "direct" && chosen.length === 1);
  const one = choice === "direct" && chosen.length === 1 ? state.riders.find((r) => r.driverId === chosen[0]) : null;
  const label =
    choice === "slider" ? "Book a Slider rider"
    : one ? `Give it to ${one.name.split(" ")[0]}`
    : choice === "direct" && !chosen.length ? "Choose a rider"
    : targets === 0 ? (choice === "area" ? "Nobody covers this area" : "No rider online")
    : !state.settings.acceptEnabled ? "Give it to the next free rider"
    : `Send to ${riderCount(targets)}`;

  const option = (value: Choice, Icon: LucideIcon, title: string, text: string) => {
    const on = choice === value;
    return (
      <button
        type="button"
        role="radio"
        aria-checked={on}
        onClick={() => {
          setPicking(value);
          setProblem(null);
        }}
        className={`flex min-h-[66px] w-full cursor-pointer items-center gap-3 rounded-2xl border p-3 text-start transition-colors ${
          on ? "border-accent bg-accent-tint/60 ring-1 ring-accent dark:border-brand-mint dark:bg-accent/15 dark:ring-brand-mint" : "border-border hover:bg-page dark:border-white/10 dark:hover:bg-white/5"
        }`}
      >
        <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${on ? "bg-accent text-white" : "bg-accent-tint text-accent dark:bg-accent/20 dark:text-brand-mint"}`}>
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-text-primary dark:text-zinc-50">{title}</span>
          <span className="block text-[13px] text-text-muted dark:text-zinc-400">{text}</span>
        </span>
        <span className={`flex size-5 shrink-0 items-center justify-center rounded-full border-[1.5px] ${on ? "border-accent dark:border-brand-mint" : "border-text-faint"}`} aria-hidden="true">
          {on && <span className="size-3 rounded-full bg-accent dark:bg-brand-mint" />}
        </span>
      </button>
    );
  };

  return (
    <Sheet
      title="Send to a rider"
      subtitle={subtitle}
      aside={<RiderAvatars names={online.map((r) => r.name)} />}
      onClose={onClose}
      footer={
        <div className="space-y-3">
          {(state.blocked || problem) && <InlineErrorMessage>{state.blocked ?? problem}</InlineErrorMessage>}
          {choice !== "slider" && !straight && (
            <div className="flex items-center justify-between ps-1">
              <span className="text-[15px] font-medium text-text-primary dark:text-zinc-100">Time to accept</span>
              <span className="flex items-center gap-2">
                <Step label="Less time" icon={Minus} disabled={time <= STEP} onClick={() => setSeconds(Math.max(STEP, time - STEP))} />
                <span className="w-16 text-center text-[15px] font-bold tabular-nums text-text-primary dark:text-zinc-50">{time} sec</span>
                <Step label="More time" icon={Plus} disabled={time >= 600} onClick={() => setSeconds(Math.min(600, time + STEP))} />
              </span>
            </div>
          )}
          <button type="button" className={MAIN} disabled={busy || (choice !== "slider" && (targets === 0 || !!state.blocked))} onClick={send}>
            {busy && <Spinner size="sm" />}
            {label}
          </button>
        </div>
      }
    >
      <div role="radiogroup" aria-label="How to send it" className="space-y-2.5">
        {option("all", Radio, "Offer to all", state.counts.all ? `${state.counts.all} online. ${state.settings.acceptEnabled ? "First to accept gets it" : "The least busy one gets it"}` : "Nobody is online")}
        {option("area", MapPin, "Offer by area", state.counts.area ? `${riderCount(state.counts.area)} ${state.counts.area === 1 ? "covers" : "cover"} ${state.area ?? "this address"}` : `No online rider covers ${state.area ?? "this address"}`)}
        {option("direct", User, "Choose a rider", "It is theirs straight away")}
        {choice === "direct" && (
          <div className="rounded-2xl border border-border dark:border-white/10" role="group" aria-label="Riders">
            {state.riders.length === 0 && <p className="p-4 text-sm text-text-muted dark:text-zinc-400">This branch has no riders yet. Add them in Settings, Team and roles.</p>}
            {state.riders.map((r) => {
              const on = chosen.includes(r.driverId);
              return (
                <button
                  key={r.driverId}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => setChosen((c) => (on ? c.filter((x) => x !== r.driverId) : [...c, r.driverId]))}
                  className="flex min-h-[52px] w-full cursor-pointer items-center gap-3 border-t border-border-light px-3.5 py-2 text-start first:border-t-0 dark:border-white/10"
                >
                  <span className={`size-2 shrink-0 rounded-full ${r.isOnline ? "bg-success" : "bg-border dark:bg-white/25"}`} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-text-primary dark:text-zinc-100">{r.name}</span>
                    <span className="block truncate text-xs text-text-muted dark:text-zinc-400">
                      {r.isOnline ? "Online" : "Offline"}, {r.activeOrders ? `${r.activeOrders} with them` : "free"}
                      {r.full ? ", at the limit" : ""}
                      {r.coversArea ? "" : ", other areas"}
                    </span>
                  </span>
                  <span className={`flex size-5 shrink-0 items-center justify-center rounded-md border-[1.5px] ${on ? "border-accent bg-accent text-white" : "border-text-faint"}`} aria-hidden="true">
                    {on && <Check className="size-3.5" strokeWidth={3} />}
                  </span>
                </button>
              );
            })}
            {chosen.length > 1 && <p className="border-t border-border-light px-3.5 py-2.5 text-xs text-text-muted dark:border-white/10 dark:text-zinc-400">With more than one, the online ones are asked and the first to accept gets it.</p>}
          </div>
        )}
        {slider && option("slider", Zap, "Slider courier", "Book an outside rider")}
      </div>
    </Sheet>
  );
}

function Step({ label, icon: Icon, disabled, onClick }: { label: string; icon: LucideIcon; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex size-10 cursor-pointer items-center justify-center rounded-xl bg-neutral-chip-bg text-text-primary transition-colors hover:bg-border disabled:opacity-40 dark:bg-white/10 dark:text-zinc-100"
    >
      <Icon className="size-4" aria-hidden="true" />
    </button>
  );
}
