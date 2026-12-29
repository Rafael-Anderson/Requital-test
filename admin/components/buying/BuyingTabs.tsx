"use client";

import Tabs from "@/components/ui/Tabs";
import { useAuth } from "@/lib/auth-context";
import { canOpen } from "@/lib/access";

export const TABS = [
  { href: "/buying", label: "Overview" },
  { href: "/buying/requests", label: "Price requests", exact: false },
  { href: "/buying/orders", label: "Orders", exact: false },
  { href: "/buying/bills", label: "Bills", exact: false },
  { href: "/buying/payments", label: "Payments" },
  { href: "/buying/suppliers", label: "Suppliers", exact: false },
  { href: "/buying/items", label: "Items" },
  { href: "/buying/suggested", label: "What to order" },
  { href: "/buying/agreements", label: "Agreements" },
  { href: "/buying/settings", label: "Settings" },
];

export default function BuyingTabs() {
  const { user } = useAuth();
  return <Tabs tabs={TABS.filter((tab) => canOpen(user, tab.href))} />;
}
