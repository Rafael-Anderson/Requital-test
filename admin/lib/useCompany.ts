"use client";

import { useEffect, useState } from "react";
import { getRegions, getShopBasics } from "@/lib/api";
import { canOpen } from "@/lib/access";
import { useAuth } from "@/lib/auth-context";
import { HOME, sales } from "@/lib/company-sales";
import { useLoad } from "@/lib/useBuying";

// Does this shop have company sales, and may this person see it? False until the shop
// has answered.
export function useCompanyOn(): boolean {
  const { user } = useAuth();
  const [on, setOn] = useState(false);
  const allowed = canOpen(user, HOME);
  useEffect(() => {
    if (!allowed) return;
    let live = true;
    getShopBasics()
      .then((s) => live && setOn(s.companySales === true))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [allowed]);
  return allowed && on;
}

export const useRegions = () => useLoad(getRegions, "regions").data;
export const useStaff = () => useLoad(sales.staff, "staff").data;
export const useCompanySettings = () => useLoad(sales.settings, "settings").data;
