"use client";

import Tabs from "@/components/ui/Tabs";
import { useAuth } from "@/lib/auth-context";
import { canOpen } from "@/lib/access";

export const TABS = [
  { href: "/inventory", label: "Ingredients" },
  { href: "/inventory/categories", label: "Categories" },
  { href: "/inventory/scan", label: "Scan to Stock" },
  { href: "/inventory/suppliers", label: "Suppliers", exact: false },
  { href: "/inventory/purchase-orders", label: "Purchase Orders", exact: false },
  { href: "/inventory/reorder", label: "Reorder" },
  { href: "/inventory/movements", label: "Movement History" },
];

export default function InventoryTabs() {
  const { user } = useAuth();
  return <Tabs tabs={TABS.filter((tab) => canOpen(user, tab.href))} />;
}
