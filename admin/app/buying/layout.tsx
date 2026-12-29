"use client";

import type { ReactNode } from "react";
import { useBasics } from "@/lib/useBuying";
import BuyingOff from "@/components/buying/BuyingOff";

export default function BuyingLayout({ children }: { children: ReactNode }) {
  const shop = useBasics();
  // Unknown (still loading, or no signal): the page shows its own loading and error.
  if (shop && !shop.buyingPlus) return <BuyingOff />;
  return children;
}
