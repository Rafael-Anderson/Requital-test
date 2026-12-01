"use client";

import { useEffect, useState } from "react";
import { getUdoraFilterShops } from "@/lib/api";
import type { UdoraFilterShop } from "@/lib/types";

// The linked Udora shops, as sub-options of Udora in the orders Source filter.
// Empty for a shop without Udora, and on any failure (the filter then simply
// has no sub-options).
export function useUdoraFilterShops(): UdoraFilterShop[] {
  const [shops, setShops] = useState<UdoraFilterShop[]>([]);
  useEffect(() => {
    let live = true;
    try {
      getUdoraFilterShops()
        .then((s) => live && setShops(Array.isArray(s) ? s : []))
        .catch(() => {});
    } catch {
      // not available (older API): no sub-options
    }
    return () => {
      live = false;
    };
  }, []);
  return shops;
}
