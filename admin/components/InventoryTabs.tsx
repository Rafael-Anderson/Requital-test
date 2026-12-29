"use client";

import Tabs from "@/components/ui/Tabs";
import { useAuth } from "@/lib/auth-context";
import { canOpen } from "@/lib/access";
import { useBuyingOn } from "@/lib/useBuying";

export const TABS = [
  { href: "/inventory", label: "Ingredients" },
  { href: "/inventory/categories", label: "Categories" },
  { href: "/inventory/scan", label: "Scan to Stock" },
  { href: "/inventory/suppliers", label: "Suppliers", exact: false },
  { href: "/inventory/purchase-orders", label: "Purchase Orders", exact: false },
  { href: "/inventory/reorder", label: "Reorder" },
  { href: "/inventory/movements", label: "Movement History" },
];

// These two live in Buying for a shop that has it.
export const MOVED_TO_BUYING = ["/inventory/suppliers", "/inventory/purchase-orders"];

export default function InventoryTabs() {
  const { user } = useAuth();
  const buyingOn = useBuyingOn();
  return <Tabs tabs={TABS.filter((tab) => canOpen(user, tab.href) && !(buyingOn && MOVED_TO_BUYING.includes(tab.href)))} />;
}
