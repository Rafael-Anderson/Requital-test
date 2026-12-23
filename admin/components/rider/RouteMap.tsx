"use client";

import { useEffect, useRef, useState } from "react";
import { getMapsFailure, loadGoogleMaps } from "@/lib/google-maps-loader";
import type { Pin } from "@/lib/rider";

// Quiet colours, so the pins and the route are what the eye finds in the sun.
const LIGHT: google.maps.MapTypeStyle[] = [
  { featureType: "all", elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { featureType: "poi", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "landscape", elementType: "geometry", stylers: [{ color: "#e9eceb" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#cfe5d3" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#bfdce5" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#ffffff" }] },
  { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: "#6b7573" }] },
];
const DARK: google.maps.MapTypeStyle[] = [
  { featureType: "all", elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { featureType: "all", elementType: "labels.text.fill", stylers: [{ color: "#9fb0ae" }] },
  { featureType: "all", elementType: "labels.text.stroke", stylers: [{ color: "#0a1618" }] },
  { featureType: "poi", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "all", elementType: "geometry", stylers: [{ color: "#14201f" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0d2a33" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#2a3a38" }] },
];

const svg = (body: string, w: number, h: number) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none">${body}</svg>`)}`;
const STORE = svg(
  `<circle cx="22" cy="22" r="20" fill="#0a1618" stroke="#fff" stroke-width="3"/><g transform="translate(12 12) scale(.83)" stroke="#00d2b4" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2 2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7"/></g>`,
  44,
  44,
);
const DROP = svg(`<path d="M22 54C22 54 41 35.5 41 21.5A19 19 0 1 0 3 21.5C3 35.5 22 54 22 54Z" fill="#008080" stroke="#fff" stroke-width="3"/><circle cx="22" cy="21.5" r="7" fill="#fff"/>`, 44, 56);

// Paid per question, so an order's route is asked for once.
const routes = new Map<string, google.maps.LatLng[] | null>();

export type MapState = "loading" | "ready" | "none";

// "none" means there is no map to show here: no key, no connection, or no pin.
// The screen then simply uses the space for something else.
export function useRouteMap(from: Pin | null, to: Pin | null, road: boolean) {
  const box = useRef<HTMLDivElement>(null);
  const possible = !!process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY && !!to;
  const [state, setState] = useState<MapState>(() => (possible && !getMapsFailure() ? "loading" : "none"));
  const key = JSON.stringify([from, to, road]);

  useEffect(() => {
    if (!possible) return;
    const [a, b, byRoad] = JSON.parse(key) as [Pin | null, Pin, boolean];
    let live = true;
    // A map that has not come up in this time is not worth waiting for on the road.
    const slow = setTimeout(() => live && setState((s) => (s === "loading" ? "none" : s)), 8000);
    const fail = () => live && setState("none");
    loadGoogleMaps(fail)
      .then((g) => {
        if (!live || !box.current) return;
        const dark = document.documentElement.classList.contains("dark");
        const map = new g.maps.Map(box.current, {
          center: b,
          zoom: 14,
          disableDefaultUI: true,
          clickableIcons: false,
          gestureHandling: "greedy",
          keyboardShortcuts: false,
          styles: dark ? DARK : LIGHT,
          backgroundColor: dark ? "#14201f" : "#e9eceb",
        });
        new g.maps.Marker({ map, position: b, icon: { url: DROP, anchor: new g.maps.Point(22, 54) }, zIndex: 2 });
        if (a) {
          new g.maps.Marker({ map, position: a, icon: { url: STORE, anchor: new g.maps.Point(22, 22) } });
          const bounds = new g.maps.LatLngBounds();
          bounds.extend(a);
          bounds.extend(b);
          map.fitBounds(bounds, { top: 84, bottom: 56, left: 48, right: 48 });
          const line = new g.maps.Polyline({ map, path: [a, b], geodesic: true, strokeColor: "#008080", strokeWeight: 5, strokeOpacity: 0.95 });
          if (byRoad) {
            const have = routes.get(key);
            if (have) line.setPath(have);
            else if (have === undefined) {
              routes.set(key, null);
              new g.maps.DirectionsService()
                .route({ origin: a, destination: b, travelMode: g.maps.TravelMode.DRIVING })
                .then((r) => {
                  const path = r.routes[0]?.overview_path;
                  if (!path?.length) return;
                  routes.set(key, path);
                  if (live) line.setPath(path);
                })
                // No route service: the straight line stays.
                .catch(() => undefined);
            }
          }
        }
        setState((s) => (s === "loading" ? "ready" : s));
      })
      .catch(fail)
      .finally(() => clearTimeout(slow));
    return () => {
      live = false;
      clearTimeout(slow);
    };
  }, [possible, key]);

  return { box, state };
}
