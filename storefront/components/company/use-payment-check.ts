"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { Checked } from "@/lib/company-sales";

const TRIES = 5;

// Back from the card page (?paid=1): the shop's server asks the card company, a few times
// if it has no answer yet. The address itself proves nothing.
export function usePaymentCheck<T>(ready: boolean, check: () => Promise<Checked<T>>, onPage: (page: T) => void): boolean {
  const cameBack = useSearchParams().get("paid") === "1";
  const [checking, setChecking] = useState(cameBack);
  useEffect(() => {
    if (!cameBack || !ready) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const look = (left: number): Promise<void> =>
      check().then(
        (page) => {
          if (!live) return;
          onPage(page);
          if (!page.waiting || left <= 1) setChecking(false);
          else timer = setTimeout(() => void look(left - 1), 3000);
        },
        () => {
          if (live) setChecking(false);
        },
      );
    void look(TRIES);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // The callbacks close over the token only, which never changes on a mounted page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameBack, ready]);
  return checking;
}
