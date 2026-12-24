"use client";

import { useState } from "react";
import { riderOrderAction } from "@/lib/api";
import { ATTENTION_TEXT, canGoToRider } from "@/lib/riders";
import { useRiderState, useRidersOn } from "@/lib/useRiders";
import type { Order } from "@/lib/types";
import Button from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import ManageDeliveryModal from "@/components/ManageDeliveryModal";
import OfferProgress from "@/components/riders/OfferProgress";
import RiderWhere from "@/components/riders/RiderWhere";
import SendToRiderSheet from "@/components/riders/SendToRiderSheet";

// The rider part of an open order (pop-up and full page): who has it, what
// happened to the last offer, "Mark ready" and "Send to a rider".
export default function RiderPanel({ order, onChanged, className = "rounded-lg p-4" }: { order: Order; onChanged: () => void; className?: string }) {
  const ridersOn = useRidersOn();
  const on = ridersOn && canGoToRider(order);
  const { state, refresh } = useRiderState(order.id, on);
  const [sending, setSending] = useState(false);
  const [slider, setSlider] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  // Accepted and not started: riders only take an order that is being prepared.
  if (ridersOn && order.status === "confirmed" && order.orderType === "delivery") {
    return (
      <section className={`border border-gray-200 dark:border-white/10 ${className}`} data-testid="rider-panel">
        <h3 className="mb-1 font-medium">Rider</h3>
        <p className="text-sm text-text-muted">Start preparing to send it to a rider.</p>
      </section>
    );
  }
  if (!on || !state) return null;
  const { offer, assigned } = state;
  const running = !!offer && ["open", "waiting"].includes(offer.status);
  const changed = () => {
    void refresh();
    onChanged();
  };

  async function ready() {
    setBusy(true);
    try {
      const next = await riderOrderAction(order.id, "ready");
      toast(next.offer?.status === "open" ? "Marked ready and offered to your riders" : "Marked ready");
      changed();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not mark it ready", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`border border-gray-200 dark:border-white/10 ${className}`} data-testid="rider-panel">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="font-medium">Rider</h3>
        {state.readyAt && !assigned && (
          <span className="rounded-full bg-accent-tint px-2 py-0.5 text-[11px] max-md:text-xs font-bold text-accent-text dark:bg-accent/20 dark:text-brand-mint">Ready</span>
        )}
      </div>
      {offer?.attention && (
        <p className="mb-2 rounded-lg bg-warning-bg px-3 py-2 text-sm font-medium text-warning-text dark:bg-amber-950 dark:text-amber-300" role="alert">
          {ATTENTION_TEXT[offer.attention]}. Send it again or choose somebody.
        </p>
      )}
      {assigned ? (
        <>
          <p className="text-sm">
            <span className="font-medium">{assigned.name}</span>
            <span className="text-text-muted">, {assigned.pickedUp ? "on the way" : "not picked up yet"}</span>
          </p>
          {assigned.pickedUp && <RiderWhere name={assigned.name} place={assigned.place ?? null} />}
        </>
      ) : offer && offer.status !== "accepted" && offer.riders.length > 0 && offer.status !== "cancelled" ? (
        <OfferProgress offer={offer} />
      ) : running ? (
        <p className="text-sm text-text-muted">
          Sends by itself {offer!.sendAt ? new Date(offer!.sendAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) : "soon"}
        </p>
      ) : (
        <p className="text-sm text-text-muted">No rider yet</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant={running || assigned ? "secondary" : "primary"} size="sm" className="h-9 px-3" onClick={() => setSending(true)}>
          {running || assigned ? "Change or cancel" : "Send to a rider"}
        </Button>
        {!state.readyAt && order.status === "preparing" && !assigned && (
          <Button size="sm" className="h-9 px-3" onClick={ready} loading={busy}>
            Mark ready
          </Button>
        )}
      </div>
      {sending && (
        <SendToRiderSheet orderId={order.id} onClose={() => setSending(false)} onChanged={changed} onSlider={assigned ? undefined : () => setSlider(true)} />
      )}
      {slider && <ManageDeliveryModal order={order} onClose={() => setSlider(false)} onChanged={changed} />}
    </section>
  );
}
