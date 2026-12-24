"use client";

import RequitalLogo from "@/components/brand/RequitalLogo";
import { useIsApp } from "@/lib/useIsApp";

// The moment between the app's own start screen and the first page. A browser shows its
// own sign of loading, so there it stays empty as before.
export default function AppLoading() {
  if (!useIsApp()) return null;
  return (
    <div role="status" className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-surface dark:bg-zinc-950">
      <RequitalLogo variant="wordmark-r" className="h-9 w-auto animate-pulse motion-reduce:animate-none" />
      <span className="sr-only">Loading</span>
    </div>
  );
}
