"use client";

import { useEffect, useRef, useState } from "react";
import { getMapsFailure, loadGoogleMaps } from "@/lib/google-maps-loader";
import { initials } from "@/lib/riders";

interface Dot {
  key: string;
  lat: number;
  lng: number;
  name: string;
  kind: "rider" | "drop";
}

// Where the shop's riders are and where they are going. Without a map key, or when the map
// cannot load, there is simply no map: the words next to it say the same.
export default function RiderPlaceMap({ dots, className = "h-56" }: { dots: Dot[]; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<google.maps.Map | null>(null);
  const markers = useRef(new Map<string, google.maps.Marker>());
  const framed = useRef("");
  const possible = !!process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY && dots.length > 0;
  const [failed, setFailed] = useState(() => !!getMapsFailure());
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!possible) return;
    let live = true;
    loadGoogleMaps(() => live && setFailed(true))
      .then((g) => {
        if (!live || !box.current || map.current) return;
        map.current = new g.maps.Map(box.current, { center: { lat: 25.2, lng: 55.27 }, zoom: 11, streetViewControl: false, mapTypeControl: false, fullscreenControl: false });
        setReady(true);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [possible]);

  useEffect(() => {
    if (!ready || !map.current) return;
    const left = new Set(markers.current.keys());
    for (const d of dots) {
      left.delete(d.key);
      const old = markers.current.get(d.key);
      if (old) {
        old.setPosition(d);
        continue;
      }
      const rider = d.kind === "rider";
      markers.current.set(
        d.key,
        new google.maps.Marker({
          position: d,
          map: map.current,
          title: d.name,
          zIndex: rider ? 2 : 1,
          label: rider ? { text: initials(d.name), color: "#ffffff", fontWeight: "700", fontSize: "12px" } : undefined,
          icon: { path: google.maps.SymbolPath.CIRCLE, scale: rider ? 15 : 7, fillColor: rider ? "#008080" : "#0a1618", fillOpacity: 1, strokeColor: "#ffffff", strokeWeight: 2 },
        }),
      );
    }
    for (const key of left) {
      markers.current.get(key)?.setMap(null);
      markers.current.delete(key);
    }
    // Framed again only when somebody joins or leaves: a person looking around is left alone.
    const who = dots.map((d) => d.key).join();
    if (who === framed.current) return;
    framed.current = who;
    const bounds = new google.maps.LatLngBounds();
    dots.forEach((d) => bounds.extend(d));
    if (dots.length === 1) map.current.setCenter(dots[0]);
    else map.current.fitBounds(bounds, 48);
  }, [ready, dots]);

  if (!possible || failed) return null;
  return <div ref={box} data-testid="rider-place-map" aria-label="Map of your riders" className={`w-full overflow-hidden rounded-[14px] border border-border dark:border-white/15 ${className} ${ready ? "" : "animate-pulse bg-zinc-100 dark:bg-zinc-800"}`} />;
}
