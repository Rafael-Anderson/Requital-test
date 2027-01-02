"use client";

import Tabs, { type TabItem } from "@/components/ui/Tabs";
import { useAccountantView } from "@/lib/useBooks";

const TABS: TabItem[] = [
  { href: "/money", label: "Overview" },
  { href: "/money/owed", label: "You are owed" },
  { href: "/money/owe", label: "You owe" },
  { href: "/money/costs", label: "Costs", exact: false },
  { href: "/money/over-time", label: "Over time" },
  { href: "/money/moves", label: "Money moved" },
  { href: "/money/profit", label: "Profit" },
  { href: "/money/labels", label: "Labels" },
  { href: "/money/look", label: "Needs a look" },
];
const ACCOUNTANT: TabItem[] = [
  { href: "/money/accounts", label: "Accounts" },
  { href: "/money/entries", label: "Entries", exact: false },
];
const LAST: TabItem[] = [{ href: "/money/settings", label: "Settings" }];
export const ALL_TABS = [...TABS, ...ACCOUNTANT, ...LAST];

export default function MoneyTabs() {
  const [accountant] = useAccountantView();
  return <Tabs tabs={[...TABS, ...(accountant ? ACCOUNTANT : []), ...LAST]} />;
}
