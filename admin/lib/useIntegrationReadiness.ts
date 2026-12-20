"use client";

import { useEffect, useState } from "react";
import { getIntegrationReadiness } from "@/lib/api";
import type { IntegrationReadiness } from "@/lib/types";

// One integration's readiness for this shop: undefined while loading, null when
// the request failed (callers then keep their own wording).
// `refreshKey` re-asks when something the answer depends on changed (a toggle).
export function useIntegrationReadiness(key: IntegrationReadiness["key"], refreshKey?: unknown) {
  const [item, setItem] = useState<IntegrationReadiness | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    // Inside .then so a missing endpoint or mock is a caught rejection.
    Promise.resolve()
      .then(() => getIntegrationReadiness())
      .then((all) => live && setItem(all.find((r) => r.key === key) ?? null))
      .catch(() => live && setItem(null));
    return () => {
      live = false;
    };
  }, [key, refreshKey]);
  return item;
}
