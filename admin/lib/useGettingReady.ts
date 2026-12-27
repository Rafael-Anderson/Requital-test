"use client";

import { useEffect, useState } from "react";
import { getShopBasics } from "./api";
import { useAuth } from "./auth-context";

// True while a new shop works through its "Get ready to open" list, for its owner. The menus
// are shorter until then. False for every older shop, null until the answer is in.
export function useGettingReady(): boolean | null {
  const { user } = useAuth();
  const [on, setOn] = useState<boolean | null>(null);
  const owner = user?.role === "admin";
  useEffect(() => {
    if (!owner) return;
    let live = true;
    getShopBasics()
      .then((s) => live && setOn(!!s.gettingReady))
      .catch(() => live && setOn(false));
    return () => {
      live = false;
    };
  }, [owner]);
  return owner ? on : false;
}
