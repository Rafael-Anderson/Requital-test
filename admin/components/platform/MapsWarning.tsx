"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getHealthReport, type HealthPart } from "@/lib/platform-api";

// Google Maps runs on Requital's own key, so a problem with it is ours to fix. It is shown
// here, to platform admins, and never to a shop owner (the map screens there only say that
// the map is not working and what to do without it).
export default function MapsWarning() {
  const [maps, setMaps] = useState<HealthPart | null>(null);
  useEffect(() => {
    let live = true;
    getHealthReport()
      .then((r) => live && setMaps(r.parts.find((p) => p.part === "maps") ?? null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (maps?.ok !== false) return null;
  return (
    <div role="status" data-testid="maps-warning" className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-amber-200 md:px-8">
      <p className="mx-auto max-w-[1400px] [overflow-wrap:anywhere]">
        <strong className="font-semibold">Google Maps is not working.</strong> {maps.text}{" "}
        <Link href="/platform/health" className="font-semibold underline">
          See Health
        </Link>
      </p>
    </div>
  );
}
