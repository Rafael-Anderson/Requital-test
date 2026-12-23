"use client";

import { RefreshCw, WifiOff } from "lucide-react";
import Skeleton from "@/components/ui/Skeleton";
import { EmptyCard, PLAIN } from "@/components/rider/parts";

export function RiderLoading({ rows = 3, tall = false }: { rows?: number; tall?: boolean }) {
  return (
    <div role="status" aria-label="Loading" className="space-y-3">
      {tall && <Skeleton className="h-[86px] w-full rounded-[18px]" />}
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-[76px] w-full rounded-[18px]" />
      ))}
    </div>
  );
}

export function RiderFailed({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <EmptyCard icon={WifiOff} title={text} text="Nothing is lost. This screen fills in as soon as there is an answer">
      <button type="button" onClick={onRetry} className={`${PLAIN} mt-5`}>
        <RefreshCw className="size-[18px]" aria-hidden="true" />
        Try again
      </button>
    </EmptyCard>
  );
}
