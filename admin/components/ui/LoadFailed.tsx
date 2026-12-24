"use client";

import { useEffect, useRef } from "react";
import { CloudOff } from "lucide-react";
import Button from "@/components/ui/Button";
import { BACK_ONLINE } from "@/lib/native";

// What a list shows when its request failed before any row arrived: say so and
// offer a retry. Without it a page that only renders `rows === null` as a
// skeleton stays on the skeleton forever once the request has errored.
export default function LoadFailed({ what, onRetry }: { what: string; onRetry: () => void }) {
  // The phone app says when the connection is back; nobody has to tap then.
  const retry = useRef(onRetry);
  useEffect(() => {
    retry.current = onRetry;
  });
  useEffect(() => {
    const again = () => retry.current();
    window.addEventListener(BACK_ONLINE, again);
    return () => window.removeEventListener(BACK_ONLINE, again);
  }, []);

  return (
    <div role="alert" className="load-failed scroll-fade-fill flex flex-col items-center gap-3 px-4 py-14 text-center">
      <span className="flex size-[52px] items-center justify-center rounded-[16px] bg-accent-tint text-accent-text md:hidden dark:bg-accent/20" aria-hidden="true">
        <CloudOff className="size-6" />
      </span>
      <p className="max-md:text-base max-md:text-text-secondary text-[13.5px] text-text-faint dark:text-zinc-400">Could not load {what}.</p>
      <Button size="sm" variant="secondary" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
