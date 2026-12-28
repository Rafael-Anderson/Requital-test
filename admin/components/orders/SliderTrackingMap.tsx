"use client";

import { useEffect, useRef, useState } from "react";
import { loadGoogleMaps } from "@/lib/google-maps-loader";

type Point = { latitude: number | null; longitude: number | null } | null | undefined;

function ll(p: Point): { lat: number; lng: number } | null {
  if (!p || p.latitude === null || p.longitude === null) return null;
  if (!Number.isFinite(p.latitude) || !Number.isFinite(p.longitude)) return null;
  return { lat: p.latitude, lng: p.longitude };
}

// A small map for the Slider tracking popup: the drop-off pin, the shop, and
// the rider's last reported position when Slider sends one. The same raw Google
// Maps loader every admin map uses. Markers move in place on refresh.
export default function SliderTrackingMap({
  dropoff,
  pickup,
  rider,
}: {
  dropoff: Point;
  pickup: Point;
  rider: Point;
}) {
  const divRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const markers = useRef<{ dropoff?: google.maps.Marker; pickup?: google.maps.Marker; rider?: google.maps.Marker }>({});
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const drop = ll(dropoff);

  useEffect(() => {
    let cancelled = false;
    if (!drop) return;
    loadGoogleMaps(() => {
      if (!cancelled) setFailed(true);
    })
      .then((g) => {
        if (cancelled || !divRef.current) return;
        mapRef.current = new g.maps.Map(divRef.current, {
          center: drop,
          zoom: 13,
          streetViewControl: false,
          mapTypeControl: false,
          fullscreenControl: false,
        });
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // The map is created once; the effect below moves the markers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || typeof google === "undefined") return;
    const place = (key: "dropoff" | "pickup" | "rider", p: Point, label: string, color: string) => {
      const pos = ll(p);
      const existing = markers.current[key];
      if (!pos) {
        existing?.setMap(null);
        delete markers.current[key];
        return;
      }
      if (existing) {
        existing.setPosition(pos);
        return;
      }
      markers.current[key] = new google.maps.Marker({
        position: pos,
        map,
        title: label,
        label: { text: label.slice(0, 1), color: "#ffffff", fontWeight: "700" },
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 11,
          fillColor: color,
          fillOpacity: 1,
          strokeColor: "#ffffff",
          strokeWeight: 2,
        },
      });
    };
    place("dropoff", dropoff, "Drop-off", "#d93f2c");
    place("pickup", pickup, "Shop", "#3f4a49");
    place("rider", rider, "Rider", "#069494");
    const bounds = new google.maps.LatLngBounds();
    let n = 0;
    for (const p of [dropoff, pickup, rider]) {
      const pos = ll(p);
      if (pos) {
        bounds.extend(pos);
        n += 1;
      }
    }
    if (n > 1) map.fitBounds(bounds, 40);
  }, [ready, dropoff, pickup, rider]);

  if (!drop) return null;
  if (failed) {
    return (
      <div className="flex h-48 w-full items-center justify-center rounded-lg border border-border px-6 text-center text-sm text-text-faint dark:border-white/15">
        The map is not working right now. The delivery itself goes on as normal.
      </div>
    );
  }
  return (
    <div
      ref={divRef}
      data-testid="slider-tracking-map"
      aria-label="Map with the drop-off point"
      className={`h-48 w-full overflow-hidden rounded-lg border border-border dark:border-white/15 ${ready ? "" : "animate-pulse bg-zinc-100 dark:bg-zinc-800"}`}
    />
  );
}
