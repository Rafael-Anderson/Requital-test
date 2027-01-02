import { BarChart3, Building2, Calculator, FileText, Gift, History, LayoutDashboard, Link2, Mail, Motorbike, Palette, Plug, Settings, Share2, ShoppingBasket, ShoppingCart, Tag, UserRound, Users, Wallet, Warehouse, type LucideIcon } from "lucide-react";
import { canOpen } from "@/lib/access";
import type { AuthUser } from "@/lib/types";
import { searchSettings } from "@/lib/settings-registry";
import { ALL_TABS as ORDER_TABS, FULLNESS_TAB, MARKETPLACE_TAB, RIDERS_TAB } from "@/components/OrdersTabs";
import { TABS as PRODUCT_TABS } from "@/components/ProductsTabs";
import { MOVED_TO_BUYING, TABS as INVENTORY_TABS } from "@/components/InventoryTabs";
import { TABS as BUYING_TABS } from "@/components/buying/BuyingTabs";
import { TABS as COMPANY_TABS } from "@/components/company/CompanyTabs";
import { ALL_TABS as MONEY_TABS } from "@/components/money/MoneyTabs";
import { TABS as REPORT_TABS } from "@/components/ReportsTabs";
import { TABS as AFFILIATE_TABS } from "@/components/AffiliateTabs";
import { TABS as INTEGRATION_TABS } from "@/components/IntegrationsTabs";
import { TABS as THEME_TABS } from "@/components/ThemeTabs";
import { BASE_TABS as CUSTOMER_TABS, REVIEWS_TAB, SEGMENTS_TAB } from "@/components/CustomersTabs";

// The phone's More page: everything that has no place in the bottom bar. The list is
// short on purpose; the search box above it finds every page and every single setting.
export interface MenuRow {
  href: string;
  label: string;
  description: string;
  icon: LucideIcon;
  // Only for a shop that has the till.
  till?: boolean;
  // Only for a shop that has the fuller buying.
  buying?: boolean;
  // Only for a shop that has company sales.
  company?: boolean;
  // Only for a shop that has the books.
  books?: boolean;
}

const GROUPS: MenuRow[][] = [
  [
    { href: "/pos", label: "Point of sale", description: "Sell in your shop", icon: Calculator, till: true },
    { href: "/deliveries", label: "My deliveries", description: "Orders you deliver yourself", icon: Motorbike },
    { href: "/dashboard", label: "Dashboard", description: "Sales and performance", icon: LayoutDashboard },
    { href: "/orders/draft-orders", label: "Draft orders", description: "Orders waiting for payment", icon: FileText },
    { href: "/orders/company", label: "Company sales", description: "Quotes, companies, invoices and money owed", icon: Building2, company: true },
    { href: "/orders/abandoned-carts", label: "Abandoned carts", description: "Shoppers who did not finish", icon: ShoppingCart },
    { href: "/inventory", label: "Inventory", description: "Stock, suppliers and purchase orders", icon: Warehouse },
    { href: "/buying", label: "Buying", description: "Orders to suppliers, bills and payments", icon: ShoppingBasket, buying: true },
    { href: "/money", label: "Money", description: "What you have, what you owe, costs and profit", icon: Wallet, books: true },
    { href: "/customers", label: "Customers", description: "Profiles, orders and reviews", icon: Users },
  ],
  [
    { href: "/products/discounts", label: "Discounts", description: "Codes and automatic offers", icon: Tag },
    { href: "/products/gift-cards", label: "Gift cards", description: "Issue and look up balances", icon: Gift },
    { href: "/marketing/campaigns", label: "Campaigns", description: "Email customers who opted in", icon: Mail },
    { href: "/affiliate", label: "Affiliate", description: "Partner links and commissions", icon: Share2 },
    { href: "/bio-links", label: "Bio links", description: "Your link in bio page", icon: Link2 },
  ],
  [
    { href: "/reports", label: "Reports", description: "Sales, products, margin and stock", icon: BarChart3 },
    { href: "/activity-log", label: "Activity log", description: "Every change, who and when", icon: History },
  ],
  [
    { href: "/theme", label: "Theme", description: "How your store looks", icon: Palette },
    { href: "/settings/users", label: "Team and roles", description: "Who can log in and what they can do", icon: UserRound },
    { href: "/integrations", label: "Integrations", description: "Payments, couriers and channels", icon: Plug },
    { href: "/settings", label: "Settings", description: "Business, tax, delivery, outlets", icon: Settings },
  ],
];

export function menuFor(user: AuthUser | null | undefined, tillOn = false, buyingOn = false, companyOn = false, booksOn = false): MenuRow[][] {
  return GROUPS.map((g) =>
    g
      .filter((r) => canOpen(user, r.href) && (tillOn || !r.till) && (buyingOn || !r.buying) && (companyOn || !r.company) && (booksOn || !r.books))
      .map((r) => (buyingOn && r.href === "/inventory" ? { ...r, description: "Stock, categories and movements" } : r)),
  ).filter((g) => g.length > 0);
}

interface MenuPage {
  href: string;
  label: string;
  where: string;
}

const from = (where: string, tabs: { href: string; label: string }[]): MenuPage[] => tabs.map(({ href, label }) => ({ href, label, where }));

const TILL_PAGES = ["/pos", "/pos/sales", "/pos/till", "/pos/day", "/pos/floor", "/pos/kitchen", "/pos/bookings", "/pos/codes", "/pos/guide", "/settings/selling/point-of-sale"];

const PAGES: MenuPage[] = [
  ...GROUPS.flat().map(({ href, label }) => ({ href, label, where: "" })),
  { href: "/orders/draft-orders/new", label: "New order", where: "Orders" },
  { href: "/pos/sales", label: "Finished sales", where: "Point of sale" },
  { href: "/pos/till", label: "Open or close the till", where: "Point of sale" },
  { href: "/pos/day", label: "Till day report", where: "Point of sale" },
  { href: "/pos/kitchen", label: "Kitchen screen", where: "Point of sale" },
  { href: "/pos/floor", label: "Tables and rooms", where: "Point of sale" },
  { href: "/pos/bookings", label: "Table bookings", where: "Point of sale" },
  { href: "/pos/codes", label: "QR codes for tables", where: "Point of sale" },
  { href: "/pos/guide", label: "Guides for staff", where: "Point of sale" },
  { href: "/products/new", label: "New product", where: "Products" },
  ...from("Orders", [...ORDER_TABS, FULLNESS_TAB, MARKETPLACE_TAB, RIDERS_TAB]),
  ...from("Products", PRODUCT_TABS),
  ...from("Inventory", INVENTORY_TABS),
  ...from("Buying", BUYING_TABS),
  ...from("Company sales", COMPANY_TABS),
  { href: "/orders/company/quotes/new", label: "New quote", where: "Company sales" },
  { href: "/orders/company/companies/new", label: "Add a company", where: "Company sales" },
  { href: "/orders/company/invoices/new", label: "New invoice for a company", where: "Company sales" },
  { href: "/buying/orders/new", label: "New order to a supplier", where: "Buying" },
  { href: "/buying/bills/new", label: "Add a supplier bill", where: "Buying" },
  ...from("Money", MONEY_TABS),
  { href: "/money/costs/new", label: "Add a cost", where: "Money" },
  ...from("Customers", [...CUSTOMER_TABS, SEGMENTS_TAB, REVIEWS_TAB]),
  ...from("Reports", REPORT_TABS),
  ...from("Affiliate", AFFILIATE_TABS),
  ...from("Theme", THEME_TABS),
  ...from("Integrations", INTEGRATION_TABS),
];

export interface MenuHit {
  href: string;
  label: string;
  where: string;
}

export function searchMenu(query: string, user: AuthUser | null | undefined, tillOn = false, buyingOn = false, companyOn = false, booksOn = false): MenuHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const seen = new Set<string>();
  const hits: MenuHit[] = [];
  const add = (hit: MenuHit) => {
    const key = `${hit.href}|${hit.label.toLowerCase()}`;
    if (buyingOn ? MOVED_TO_BUYING.includes(hit.href) : hit.href.startsWith("/buying")) return;
    if (!companyOn && hit.href.startsWith("/orders/company")) return;
    if (!booksOn && hit.href.startsWith("/money")) return;
    if (seen.has(key) || !canOpen(user, hit.href) || (!tillOn && TILL_PAGES.includes(hit.href))) return;
    seen.add(key);
    hits.push(hit);
  };
  for (const p of PAGES) if (words.every((w) => `${p.label} ${p.where}`.toLowerCase().includes(w))) add(p);
  for (const s of searchSettings(query)) add({ href: s.href, label: s.label, where: s.location });
  return hits.slice(0, 40);
}
