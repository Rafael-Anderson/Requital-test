"use client";

import { useEffect, useState } from "react";
import { Clock, EyeOff, MapPin, Store } from "lucide-react";
import { appHas11, onPhone } from "@/lib/native";
import { agreeToShare, matchSharing, sharingChoice, stopSharing, useSharing } from "@/lib/place-sharing";
import { useIsApp } from "@/lib/useIsApp";
import Sheet from "@/components/ui/Sheet";
import { MAIN, PLAIN, SOFT, TILE, TITLE } from "@/components/phone/look";
import { useRider } from "@/components/rider/RiderProvider";

export function useCarrying() {
  const { orders } = useRider();
  return orders?.some((o) => o.pickedUp && !o.done && !o.orderCancelled) ?? null;
}

// The reason, before the phone's own question. Mirrors backend/src/riders/rider-location.service.ts.
const WHY = [
  { icon: Clock, text: "Only while you carry an order, also with the screen off. It stops by itself when the delivery ends" },
  { icon: Store, text: "Only your shop sees it. The customer does not" },
  { icon: EyeOff, text: "Only your newest place is kept. It is deleted when the delivery ends, and never kept longer than an hour" },
];

export function WhySheet({ onClose, onYes }: { onClose: () => void; onYes: () => void }) {
  return (
    <Sheet
      title="Show your shop where you are?"
      onClose={onClose}
      footer={
        <div className="space-y-2.5">
          <button type="button" className={MAIN} onClick={onYes}>
            Share my location
          </button>
          <button type="button" className={PLAIN} onClick={onClose}>
            Not now
          </button>
        </div>
      }
    >
      <ul className="space-y-4">
        {WHY.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-start gap-3">
            <span className={`${TILE} size-10 rounded-xl`}>
              <Icon className="size-5" strokeWidth={1.9} aria-hidden="true" />
            </span>
            <span className={`pt-1.5 text-[15px] leading-snug ${TITLE}`}>{text}</span>
          </li>
        ))}
      </ul>
      <p className={`mt-4 text-[15px] ${SOFT}`}>You can deliver without it, and change this under Me.</p>
    </Sheet>
  );
}

/** In the app: runs with the first pick-up and stops with the last delivery. */
export default function PlaceSharing() {
  const app = useIsApp();
  const { queue, noConnection } = useRider();
  const carrying = useCarrying();
  const [asking, setAsking] = useState(false);
  // The shop has to have the pick-up first.
  const settled = queue.waiting === 0;

  useEffect(() => {
    if (!app || !appHas11() || carrying === null) return;
    const match = () => {
      if (carrying && sharingChoice() === null) setAsking(true);
      else void matchSharing(carrying);
    };
    const first = setTimeout(match, 0);
    const again = carrying ? setInterval(match, 60_000) : undefined;
    const stop = onPhone("resume", match);
    return () => {
      clearTimeout(first);
      clearInterval(again);
      stop();
    };
  }, [app, carrying, settled]);

  // With no signal the shop could not see it anyway: asked when there is one.
  if (!asking || !carrying || noConnection) return null;
  return (
    <WhySheet
      onClose={() => {
        setAsking(false);
        void stopSharing();
      }}
      onYes={() => {
        setAsking(false);
        void agreeToShare(true);
      }}
    />
  );
}

/** One line on the rider's screens while the shop can see them. */
export function SharingLine() {
  const sharing = useSharing();
  if (sharing !== "on") return null;
  return (
    <p className={`mt-3 flex items-center gap-2 px-1 text-sm ${SOFT}`}>
      <MapPin className="size-4 shrink-0 text-accent dark:text-brand-mint" aria-hidden="true" />
      Your shop sees where you are until this delivery ends
    </p>
  );
}
