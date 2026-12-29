"use client";

import { useEffect, useState } from "react";
import { contentProblem, sales, tidy, type Priced, type QuoteContent } from "@/lib/company-sales";

// The server's figures for what is on the screen, a moment after the last key. While a
// line is half typed the last answer stays.
export function usePreview(companyId: number, outletId: number, content: QuoteContent, start: Priced | null) {
  const [answer, setAnswer] = useState<{ key: string; priced: Priced } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const clean = tidy(content);
  const problem = contentProblem(clean);
  const key = JSON.stringify([companyId, outletId, clean]);
  useEffect(() => {
    if (problem || !companyId || !outletId) return;
    let live = true;
    const t = setTimeout(() => {
      const [c, o, body] = JSON.parse(key) as [number, number, QuoteContent];
      sales
        .preview({ companyId: c, outletId: o, content: body })
        .then((priced) => {
          if (!live) return;
          setAnswer({ key, priced });
          setFailed(null);
        })
        .catch((e: unknown) => live && setFailed(e instanceof Error ? e.message : "Could not work out the total"));
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key, problem, companyId, outletId]);
  return { priced: answer?.priced ?? start, fresh: answer?.key === key, failed: problem ?? failed };
}
