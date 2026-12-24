"use client";

import { MapPin } from "lucide-react";
import RiderPlaceMap from "@/components/riders/RiderPlaceMap";
import { SOFT } from "@/components/phone/look";
import { placeAge, type RiderPlace } from "@/lib/riders";

/** Under the rider's name in an order: where they are, once they have picked it up. */
export default function RiderWhere({ name, place, pin }: { name: string; place: RiderPlace | null; pin?: { lat: number; lng: number } | null }) {
  if (!place) return <p className={`mt-2 text-sm ${SOFT}`}>{name.split(" ")[0]} does not share their location for this delivery</p>;
  return (
    <div className="mt-3 space-y-2" data-testid="rider-where">
      <RiderPlaceMap
        dots={[
          { key: "rider", kind: "rider", name, lat: place.lat, lng: place.lng },
          ...(pin ? [{ key: "drop", kind: "drop" as const, name: "Drop-off", ...pin }] : []),
        ]}
      />
      <a href={`https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lng}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent-text dark:text-brand-mint">
        <MapPin className="size-4" aria-hidden="true" />
        Seen {placeAge(place.secondsAgo)}. Open in Maps
      </a>
    </div>
  );
}
