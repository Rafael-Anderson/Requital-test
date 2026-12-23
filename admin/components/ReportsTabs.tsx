"use client";

import Tabs from "@/components/ui/Tabs";
import { useAuth } from "@/lib/auth-context";
import { canOpen } from "@/lib/access";

// "/reports" would startsWith-match every sub-route too — only an exact
// match counts as active for the General Report tab itself, so it's the one
// entry left at the default `exact: true`.
export const TABS = [
  { href: "/reports", label: "General Report" },
  { href: "/reports/monthly", label: "Monthly Report", exact: false },
  { href: "/reports/product-sales", label: "Product Sale Report", exact: false },
  { href: "/reports/external-delivery", label: "External Delivery Report", exact: false },
  { href: "/reports/prep-time", label: "Prep Time", exact: false },
  { href: "/reports/margin", label: "Margin", exact: false },
  { href: "/reports/inventory", label: "Inventory", exact: false },
  { href: "/reports/attribution", label: "Attribution", exact: false },
];

export default function ReportsTabs() {
  const { user } = useAuth();
  return <Tabs tabs={TABS.filter((tab) => canOpen(user, tab.href))} className="mb-6" />;
}
