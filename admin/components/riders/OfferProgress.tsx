"use client";

import { Check, Clock, X } from "lucide-react";
import { clock, type RiderState } from "@/lib/riders";
import { useCountdown } from "@/lib/useRiders";

const ANSWER = {
  offered: { text: "Deciding", icon: Clock, tone: "text-text-muted dark:text-zinc-400" },
  declined: { text: "Declined", icon: X, tone: "text-danger-text dark:text-red-400" },
  accepted: { text: "Accepted", icon: Check, tone: "text-accent-text dark:text-brand-mint" },
  missed: { text: "No answer", icon: Clock, tone: "text-text-muted dark:text-zinc-400" },
};

// The live side of an offer: time left, and who said what.
export default function OfferProgress({ offer }: { offer: NonNullable<RiderState["offer"]> }) {
  const left = useCountdown(offer.secondsLeft);
  return (
    <div>
      {offer.status === "open" && (
        <div className="mb-3">
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-semibold text-text-primary dark:text-zinc-100">
              Waiting for a rider{offer.round > 1 ? `, try ${offer.round}` : ""}
            </span>
            <span className="text-lg font-bold tabular-nums text-text-primary dark:text-zinc-50" aria-label={`${left} seconds left`}>
              {clock(left)}
            </span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-accent-tint dark:bg-white/10" aria-hidden="true">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-300 ease-linear dark:bg-brand-mint"
              style={{ width: `${Math.min(100, (left / offer.acceptSeconds) * 100)}%` }}
            />
          </div>
        </div>
      )}
      <ul className="divide-y divide-border-light dark:divide-white/10">
        {offer.riders.map((r) => {
          const a = ANSWER[r.status];
          return (
            <li key={r.driverId} className="flex min-h-10 items-center justify-between gap-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="block truncate font-medium text-text-primary dark:text-zinc-100">{r.name}</span>
                {r.reason && <span className="block text-xs text-text-muted dark:text-zinc-400">{r.reason}</span>}
              </span>
              <span className={`flex shrink-0 items-center gap-1 text-xs font-semibold ${a.tone}`}>
                <a.icon className="size-3.5" aria-hidden="true" />
                {a.text}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
