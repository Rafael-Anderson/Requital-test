"use client";

import Tabs, { type TabItem } from "@/components/ui/Tabs";
import { useAuth } from "@/lib/auth-context";
import { marketplaceDeskVisible, useChannelAvailability } from "@/lib/useChannelAvailability";
import { useRidersOn } from "@/lib/useRiders";
import { useOrderLimitsOn } from "@/lib/order-limits";
import { canOpen } from "@/lib/access";
import { useCompanyOn } from "@/lib/useCompany";

export const ALL_TABS: TabItem[] = [
  { href: "/orders", label: "Live Orders" },
  { href: "/orders/history", label: "Order History" },
  // Mirrors the backend's own @Roles() on these controllers — draft-orders.controller.ts
  // (admin, order_manager) and abandoned-carts.controller.ts (admin only) — so a tab
  // never appears for a role that would just 403 clicking it.
  { href: "/orders/draft-orders", label: "Draft Orders" },
  { href: "/orders/abandoned-carts", label: "Abandoned Carts" },
  // Both reachable by every role that can view Orders — no roles
  // restriction, same as Live Orders/Order History above. Mirrors the
  // backend's own @Roles on PATCH /outlets/:id/status and the
  // method-level override on GET /reports/external-delivery.
  { href: "/orders/branch-status", label: "Branch Status" },
  { href: "/orders/external-delivery", label: "External Delivery" },
  // Mirrors the backend's @Roles('admin','branch') on drivers/delivery-runs: order_manager
  // and viewer have no dispatch access, so the tab never appears for them.
  { href: "/orders/runs", label: "Delivery Runs" },
];

// The riders and the cash they hold. Only for a shop that uses rider accounts.
export const RIDERS_TAB: TabItem = { href: "/orders/drivers", label: "Riders" };

// Mirrors GET /channels/orders (admin, branch, order_manager). Shown only for a
// shop that has the feature or any connection, so every other shop sees no tab.
export const MARKETPLACE_TAB: TabItem = { href: "/orders/marketplace", label: "Marketplace" };

// How full each day is. Only for a shop that has set an order limit or a special date.
export const FULLNESS_TAB: TabItem = { href: "/orders/schedule", label: "How full" };

// Quotes, companies and their invoices. Only for a shop that has it.
export const COMPANY_TAB: TabItem = { href: "/orders/company", label: "Company sales", exact: false };

export default function OrdersTabs() {
  const { user } = useAuth();
  const canDesk = canOpen(user, MARKETPLACE_TAB.href);
  const { data: availability } = useChannelAvailability(canDesk);
  const ridersOn = useRidersOn();
  const limitsOn = useOrderLimitsOn();
  const companyOn = useCompanyOn();
  const tabs = ALL_TABS.filter((tab) => canOpen(user, tab.href));
  if (canDesk && marketplaceDeskVisible(availability)) tabs.splice(2, 0, MARKETPLACE_TAB);

  if (limitsOn && canOpen(user, FULLNESS_TAB.href)) tabs.splice(1, 0, FULLNESS_TAB);
  if (ridersOn && canOpen(user, RIDERS_TAB.href)) tabs.push(RIDERS_TAB);
  if (companyOn) tabs.splice(2, 0, COMPANY_TAB);

  return <Tabs tabs={tabs} />;
}
