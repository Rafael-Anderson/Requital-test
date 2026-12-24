"use client";

import { useEffect, useState } from "react";
import { getRatingSummary } from "./api";
import { useHomeSeed } from "./home-seed";
import { useShop } from "./shop-context";
import type { RatingSummary } from "./types";

// The shop's real average rating, or null while it is unknown or nobody has rated yet.
export function useRatingSummary(wanted: boolean): { summary: RatingSummary | null; loaded: boolean } {
  const { shopSlug, previewToken } = useShop();
  const seeded = useHomeSeed()?.rating;
  const [state, setState] = useState<{ summary: RatingSummary | null; loaded: boolean }>({
    summary: seeded ?? null,
    loaded: seeded !== undefined,
  });
  const hasSeed = seeded !== undefined;
  useEffect(() => {
    if (!wanted || hasSeed) return;
    let cancelled = false;
    getRatingSummary(shopSlug, previewToken)
      .then((res) => !cancelled && setState({ summary: res.summary, loaded: true }))
      .catch(() => !cancelled && setState({ summary: null, loaded: true }));
    return () => {
      cancelled = true;
    };
  }, [wanted, hasSeed, shopSlug, previewToken]);
  return state;
}
