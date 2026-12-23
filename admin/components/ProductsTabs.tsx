"use client";

import Tabs from "@/components/ui/Tabs";
import { useAuth } from "@/lib/auth-context";
import { canOpen } from "@/lib/access";

export const TABS = [
  { href: "/products", label: "Products" },
  { href: "/products/categories", label: "Collections" },
  { href: "/products/templates", label: "Templates" },
  { href: "/products/discounts", label: "Discounts" },
  { href: "/products/gift-cards", label: "Gift Cards" },
  { href: "/products/brands", label: "Brands" },
];

export default function ProductsTabs() {
  const { user } = useAuth();
  return <Tabs tabs={TABS.filter((tab) => canOpen(user, tab.href))} />;
}
