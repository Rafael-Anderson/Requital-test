"use client";

import { useEffect, useState } from "react";
import { getShopBasics } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { canOpen } from "@/lib/access";

// Does this shop use the till, and may this person sell on it? False until the shop has answered.
export function useTillOn(): boolean {
  const { user } = useAuth();
  const [on, setOn] = useState(false);
  const allowed = canOpen(user, "/pos");
  useEffect(() => {
    if (!allowed) return;
    let live = true;
    getShopBasics()
      .then((s) => live && setOn(s.pointOfSale === true))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [allowed]);
  return allowed && on;
}
