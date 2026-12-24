"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ridersOnTheWay } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { canOpen } from "@/lib/access";
import { placeAge, type RiderOnTheWay } from "@/lib/riders";
import RiderPlaceMap from "@/components/riders/RiderPlaceMap";
import { SOFT, TITLE } from "@/components/phone/look";

const POLL_MS = 15_000;

// Riders who carry an order now. Only there while somebody does.
export default function OnTheWay({ outletId }: { outletId: number | null }) {
  const { user } = useAuth();
  const [riders, setRiders] = useState<RiderOnTheWay[]>([]);
  useEffect(() => {
    let live = true;
    // The last answer stays when one is missed: the next poll is seconds away.
    const load = () => {
      if (document.visibilityState !== "visible") return;
      ridersOnTheWay(outletId)
        .then((r) => live && setRiders(r))
        .catch(() => undefined);
    };
    const first = setTimeout(load, 0);
    const id = setInterval(load, POLL_MS);
    return () => {
      live = false;
      clearTimeout(first);
      clearInterval(id);
    };
  }, [outletId]);
  const dots = useMemo(
    () => {
      const seen = riders.filter((r) => r.place);
      if (!seen.length) return [];
      return [
        ...seen.map((r) => ({ key: `r${r.driverId}`, kind: "rider" as const, name: r.name, lat: r.place!.lat, lng: r.place!.lng })),
        ...seen.flatMap((r) => r.orders.filter((o) => o.pin).map((o) => ({ key: `o${o.orderId}`, kind: "drop" as const, name: `#${o.orderNumber}`, ...o.pin! }))),
      ];
    },
    [riders],
  );
  if (!riders.length) return null;
  const opens = canOpen(user, "/orders");
  return (
    <section aria-labelledby="on-the-way" className="mt-4 rounded-[18px] border border-border bg-surface p-4 dark:border-white/10 dark:bg-zinc-900">
      <h2 id="on-the-way" className={`text-[17px] font-bold ${TITLE}`}>
        On the way now
      </h2>
      <div className="mt-3 grid gap-4 md:grid-cols-[1.4fr_1fr]">
        <RiderPlaceMap dots={dots} className="h-60 md:h-72" />
        <ul className="divide-y divide-border-light dark:divide-white/10">
          {riders.map((r) => (
            <li key={r.driverId} className="py-2.5 first:pt-0">
              <p className={`text-base font-bold ${TITLE}`}>{r.name}</p>
              <p className={`text-sm ${SOFT}`}>{r.place ? `Seen ${placeAge(r.place.secondsAgo)}` : "Location not shared"}</p>
              <p className="flex flex-wrap gap-x-4">
                {r.orders.map((o) => {
                  const text = `#${o.orderNumber}${o.area ? `, ${o.area}` : ""}`;
                  return opens ? (
                    <Link key={o.orderId} href={`/orders?orderId=${o.orderId}`} className="inline-flex min-h-11 items-center text-[15px] font-semibold text-accent-text md:min-h-8 dark:text-brand-mint">
                      {text}
                    </Link>
                  ) : (
                    <span key={o.orderId} className="text-[15px]">
                      {text}
                    </span>
                  );
                })}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
