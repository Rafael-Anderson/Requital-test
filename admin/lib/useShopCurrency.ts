"use client";

import { useEffect, useState } from "react";
import { getShopBasics } from "./api";

export function useShopCurrency(): string | null {
  const [currency, setCurrency] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    getShopBasics()
      .then((s) => live && setCurrency(s.currency))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return currency;
}
