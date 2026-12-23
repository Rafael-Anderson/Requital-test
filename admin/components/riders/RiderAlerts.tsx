"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { TriangleAlert, X } from "lucide-react";
import { riderOrderAction } from "@/lib/api";
import { ATTENTION_TEXT } from "@/lib/riders";
import { useLiveOffers, useRidersOn } from "@/lib/useRiders";
import { useNoticeSource } from "@/lib/notices";
import { playOrderSound } from "@/lib/notification-sound";

// On every page: orders no rider took, were handed back, or could not be
// delivered. Stays until somebody sends the order again or puts it away.
export default function RiderAlerts() {
  const on = useRidersOn();
  const { offers, refresh } = useLiveOffers(on, 15_000);
  const seen = useRef<Set<number> | null>(null);
  const waiting = offers.filter((o) => o.attention);
  const key = waiting.map((o) => o.id).join(",");

  useEffect(() => {
    const ids = key ? key.split(",").map(Number) : [];
    if (seen.current && ids.some((id) => !seen.current!.has(id))) playOrderSound();
    seen.current = new Set(ids);
  }, [key]);

  const putAway = (orderId: number) => void riderOrderAction(orderId, "cancel").catch(() => {}).then(refresh);
  useNoticeSource(
    "rider",
    on
      ? waiting.map((o) => ({ id: String(o.id), text: `#${o.orderNumber} ${ATTENTION_TEXT[o.attention!]}`, action: { label: "Open the order", href: `/orders?orderId=${o.orderId}` }, dismiss: () => putAway(o.orderId) }))
      : [],
  );

  if (!on || !waiting.length) return null;
  return (
    <div role="alert" className="max-md:hidden border-b border-amber-200 bg-warning-bg text-sm text-warning-text dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
      {waiting.slice(0, 3).map((o) => (
        <div key={o.id} className="flex min-h-11 items-center gap-3 px-4 md:px-6">
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">
            <strong>#{o.orderNumber}</strong> {ATTENTION_TEXT[o.attention!]}
          </span>
          <Link href={`/orders?orderId=${o.orderId}`} className="shrink-0 py-2 font-semibold underline underline-offset-2">
            Open
          </Link>
          <button
            type="button"
            aria-label={`Put away the alert for order ${o.orderNumber}`}
            className="flex size-9 shrink-0 cursor-pointer items-center justify-center"
            onClick={() => putAway(o.orderId)}
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      ))}
      {waiting.length > 3 && <p className="px-4 pb-2 md:px-6">And {waiting.length - 3} more</p>}
    </div>
  );
}
