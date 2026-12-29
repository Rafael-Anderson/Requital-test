"use client";

import Tabs from "@/components/ui/Tabs";
import { useAuth } from "@/lib/auth-context";
import { canOpen } from "@/lib/access";

export const TABS = [
  { href: "/orders/company", label: "Overview" },
  { href: "/orders/company/quotes", label: "Quotes", exact: false },
  { href: "/orders/company/companies", label: "Companies", exact: false },
  { href: "/orders/company/repeating", label: "Repeating orders", exact: false },
  { href: "/orders/company/invoices", label: "Invoices", exact: false },
  { href: "/orders/company/owed", label: "Who owes you" },
  { href: "/orders/company/payments", label: "Payments" },
  { href: "/orders/company/team", label: "Salespeople" },
  { href: "/orders/company/settings", label: "Settings" },
];

export default function CompanyTabs() {
  const { user } = useAuth();
  return <Tabs tabs={TABS.filter((tab) => canOpen(user, tab.href))} />;
}
