"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { useIsApp } from "./useIsApp";

// A rider moves between their screens with no signal. In the app those screens are all
// loaded already (RiderScreens), so only the address changes; the website navigates as ever.
export function useGo(): (path: string, how?: "replace") => void {
  const app = useIsApp();
  const router = useRouter();
  return useCallback(
    (path, how) => {
      if (!app) return how === "replace" ? router.replace(path) : router.push(path);
      if (how === "replace") window.history.replaceState(null, "", path);
      else window.history.pushState(null, "", path);
      window.scrollTo(0, 0);
    },
    [app, router],
  );
}
