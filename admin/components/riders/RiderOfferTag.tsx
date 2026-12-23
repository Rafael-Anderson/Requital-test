"use client";

import { Bike } from "lucide-react";
import { ATTENTION_TEXT, clock, type LiveOffer } from "@/lib/riders";
import { useCountdown } from "@/lib/useRiders";

// The offer on an order card: who was asked and how long is left, or why
// somebody should look. Same shape as DeliveryAssignmentTag.
export default function RiderOfferTag({ offer }: { offer: LiveOffer | undefined }) {
  const left = useCountdown(offer?.secondsLeft ?? null);
  if (!offer) return null;
  const text = offer.attention
    ? ATTENTION_TEXT[offer.attention]
    : offer.status === "waiting"
      ? `Sends ${offer.sendAt ? new Date(offer.sendAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "soon"}`
      : `Offered to ${offer.asked - offer.declined} · ${clock(left)}`;
  return (
    <span
      data-testid="rider-offer-tag"
      className={`inline-flex w-fit min-w-0 max-w-[14rem] items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] max-md:text-xs font-bold leading-4 tabular-nums ${
        offer.attention ? "bg-warning-bg text-warning-text dark:bg-amber-950 dark:text-amber-300" : "bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-brand-mint"
      }`}
    >
      <Bike className="size-3 shrink-0" aria-hidden="true" />
      <span className="min-w-0 truncate">{text}</span>
    </span>
  );
}
