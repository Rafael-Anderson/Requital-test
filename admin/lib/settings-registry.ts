import { canOpen } from "./access";
import type { AuthUser } from "./types";

// The Settings information architecture (docs/plans/product-capability-audit.md
// §14.4) as data: one place that drives the sidebar (SettingsNav), the landing
// page's grouped cards and its search. Adding a settings page means adding it
// here, or it is unreachable from navigation and search.
//
// Only pages that exist today are listed. §14.4's NEW groups (Operations, Developer, Data & Privacy) are
// deliberately absent until their features land; an empty group is the dumping ground again.

export interface SettingsPage {
  href: string;
  label: string;
  description: string;
  // True for a page that lives in another top-level app (Integrations, Theme).
  external?: boolean;
  // Shown only when the shop has rider accounts on.
  riders?: boolean;
  // Shown only when the shop has the till.
  till?: boolean;
  // What a new shop needs before it opens. Until then the menus show these first.
  dayOne?: boolean;
}

export interface SettingsGroup {
  id: string;
  label: string;
  // The merchant question the group answers (§14.4: "group by the question").
  question: string;
  pages: SettingsPage[];
}

export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    id: "business",
    label: "Business",
    question: "Who are we?",
    pages: [
      { href: "/settings/business/information", label: "Business Information", description: "Name, logo, legal details and contact", dayOne: true },
      { href: "/settings/business/domain", label: "Domain", description: "Your store address and custom domain" },
      { href: "/settings/business/sending-domain", label: "Sending domain", description: "Send customer emails from your own domain" },
      { href: "/settings/business/store-configuration", label: "Store Configuration", description: "Language, cart and checkout behaviour" },
      { href: "/settings/business/custom-fields", label: "Custom fields", description: "Extra fields on products and other records" },
      { href: "/settings/business/plan-billing", label: "Plan & Billing", description: "Your plan, this month's order usage and what the plan includes" },
    ],
  },
  {
    id: "selling",
    label: "Selling",
    question: "What do I charge and how do I get paid?",
    pages: [
      { href: "/settings/selling/money-tax", label: "Money & Tax", description: "Currency, tax rate, tax type, tax label and TRN", dayOne: true },
      { href: "/settings/business/tax-classes", label: "Tax Classes", description: "Standard, zero-rated and exempt tax treatments" },
      { href: "/settings/selling/products-stock", label: "Products and stock", description: "Auto-deduct ingredient stock and how the product editor opens" },
      { href: "/settings/selling/loyalty", label: "Loyalty", description: "Points customers earn on delivered orders" },
      { href: "/settings/selling/gifts", label: "Gifts", description: "Gift options at checkout, saved recipients and date reminders" },
      { href: "/settings/selling/point-of-sale", label: "Point of sale", description: "How your till works, what a cashier may do and the receipt", till: true },
      { href: "/integrations/payments", label: "Payments", description: "Card processor and gateway credentials", external: true, dayOne: true },
    ],
  },
  {
    id: "fulfilment",
    label: "Fulfilment",
    question: "How do orders reach customers?",
    pages: [
      { href: "/settings/fulfilment/delivery", label: "Delivery", description: "Default fee, delivery hours, time slots, prep times and payment methods, for every outlet", dayOne: true },
      { href: "/settings/fulfilment/pickup", label: "Pickup", description: "Pickup hours, time slots, prep times and payment methods, for every outlet", dayOne: true },
      { href: "/settings/fulfilment/order-limits", label: "Order limits", description: "How many orders fit in a slot and a day, closed dates, busy dates, notice and minimum order" },
      { href: "/settings/fulfilment/riders", label: "Delivery and riders", description: "How orders are sent to your own riders, time to accept, limits and proof", riders: true },
      { href: "/integrations", label: "Couriers", description: "Slider and other delivery providers", external: true },
    ],
  },
  {
    id: "outlets",
    label: "Outlets",
    question: "Where do we operate?",
    pages: [
      { href: "/settings/outlets", label: "Outlets", description: "Per-outlet name, contact, address, hours, zones and QR code", dayOne: true },
    ],
  },
  {
    id: "storefront",
    label: "Storefront",
    question: "How does the shop look and show up?",
    pages: [
      { href: "/theme", label: "Theme", description: "Layout, colours and sections", external: true, dayOne: true },
      { href: "/settings/storefront/display", label: "Display", description: "Product list layout, image zoom and collection menu" },
      { href: "/settings/storefront/arabic", label: "Arabic", description: "Sell in English and Arabic, and write your Arabic texts" },
      { href: "/settings/business/online-presence", label: "Online Presence", description: "Social media links", dayOne: true },
      { href: "/settings/business/seo", label: "SEO", description: "Meta title, description, sharing image, sitemap, robots.txt and AI services" },
      { href: "/settings/business/policy-pages", label: "Policy Pages", description: "Terms, privacy, refund, payment and shipping policies", dayOne: true },
      { href: "/settings/storefront/redirects", label: "Redirects", description: "Old URLs that forward to the right page, and a report of missing pages" },
    ],
  },
  {
    id: "team",
    label: "Team",
    question: "Who can do what?",
    pages: [
      { href: "/settings/users", label: "Team and roles", description: "Who can log in, what they can do, invites and riders" },
      { href: "/settings/security", label: "Security", description: "Your password, two-factor authentication and the devices you are signed in on", dayOne: true },
    ],
  },
  {
    id: "notifications",
    label: "Notifications",
    question: "What do we send, and to whom?",
    pages: [
      { href: "/settings/notifications", label: "Notifications", description: "New orders on this phone, customer emails and summary emails" },
    ],
  },
  {
    id: "integrations",
    label: "Integrations",
    question: "What is connected?",
    pages: [
      { href: "/integrations/messaging", label: "Messaging", description: "WhatsApp number, notifications and API credentials", external: true },
      { href: "/integrations/analytics", label: "Analytics & Pixels", description: "Tracking pixels and analytics credentials", external: true },
      { href: "/integrations/sales-channels", label: "Sales channels", description: "Shopify, Deliveroo and Talabat connections, item links and order alerts", external: true },
      { href: "/integrations/google-merchant", label: "Google Merchant Center", description: "Product feed for Google Shopping and free listings", external: true },
    ],
  },
  {
    id: "diagnostics",
    label: "Diagnostics",
    question: "Is something broken?",
    pages: [
      { href: "/settings/diagnostics", label: "Diagnostics", description: "Webhook activity and failed background jobs" },
    ],
  },
];

// Only the pages this account can open (a Store manager sees a few of them).
export function settingsGroupsFor(user: AuthUser | null, ridersOn = false, dayOneOnly = false, tillOn = false): SettingsGroup[] {
  return SETTINGS_GROUPS.map((g) => ({ ...g, pages: g.pages.filter((p) => canOpen(user, p.href) && (ridersOn || !p.riders) && (tillOn || !p.till) && (!dayOneOnly || p.dayOne)) })).filter((g) => g.pages.length > 0);
}

// Individual settings, so a merchant can search for "VAT" or "prep time"
// rather than guessing which page it is on. `page` is the href of the page
// that edits it. Dead settings (documented in §14.2 as having no consumer) are
// intentionally not indexed: searching should only ever find something that
// does something.
interface SettingEntry {
  label: string;
  page: string;
  keywords?: string;
}

const SETTINGS: SettingEntry[] = [
  // Business Information
  { label: "Store published", page: "/settings/business/information", keywords: "publish live open store" },
  { label: "Logo", page: "/settings/business/information" },
  { label: "Display name", page: "/settings/business/information" },
  { label: "Business name", page: "/settings/business/information", keywords: "brand" },
  { label: "Legal business name", page: "/settings/business/information", keywords: "trademark" },
  { label: "Email", page: "/settings/business/information", keywords: "contact" },
  { label: "Description", page: "/settings/business/information" },
  { label: "Country", page: "/settings/business/information" },
  { label: "Address", page: "/settings/business/information" },
  { label: "Email notifications", page: "/settings/notifications", keywords: "notify" },
  { label: "Abandoned cart recovery emails", page: "/settings/notifications", keywords: "abandoned cart reminder" },
  { label: "New orders on this phone", page: "/settings/notifications", keywords: "push notification alert mobile sound" },
  { label: "Daily sales summary email", page: "/settings/notifications", keywords: "report closing" },
  { label: "Weekly sales digest", page: "/settings/notifications", keywords: "report monday email" },
  { label: "Low-stock summary email", page: "/settings/notifications", keywords: "digest inventory" },
  { label: "Auto-deduct ingredient stock", page: "/settings/selling/products-stock", keywords: "inventory" },
  { label: "Gift options at checkout", page: "/settings/selling/gifts", keywords: "hide prices surprise recipient present card message" },
  { label: "Date reminders", page: "/settings/selling/gifts", keywords: "occasion birthday anniversary email recipient" },
  { label: "Product editor mode", page: "/settings/selling/products-stock", keywords: "simple advanced" },
  // Domain
  { label: "Custom domain", page: "/settings/business/domain", keywords: "dns verification subdomain" },
  // Sending domain
  { label: "Sending domain", page: "/settings/business/sending-domain", keywords: "email from address dns spf dkim customer emails" },
  // Store Configuration (the settings that stayed)
  { label: "Default language", page: "/settings/business/store-configuration", keywords: "arabic english" },
  { label: "Default delivery fee", page: "/settings/fulfilment/delivery", keywords: "shipping" },
  { label: "Business hours", page: "/settings/business/store-configuration", keywords: "opening" },
  { label: "Disable store cart", page: "/settings/business/store-configuration", keywords: "buy now contact to order" },
  { label: "Customer survey", page: "/settings/business/store-configuration", keywords: "post-purchase feedback rating" },
  // Money & Tax
  { label: "Currency", page: "/settings/selling/money-tax", keywords: "aed sar kwd usd" },
  { label: "Tax rate", page: "/settings/selling/money-tax", keywords: "vat percent" },
  { label: "Tax type", page: "/settings/selling/money-tax", keywords: "inclusive exclusive vat" },
  { label: "Tax on delivery fee", page: "/settings/selling/money-tax", keywords: "vat shipping" },
  { label: "Tax registration number (TRN)", page: "/settings/selling/money-tax", keywords: "vat invoice trn" },
  { label: "Tax display text", page: "/settings/selling/money-tax", keywords: "including vat label" },
  // Fulfilment
  { label: "Same-day orders", page: "/settings/fulfilment/delivery", keywords: "order dates" },
  { label: "Next-day orders", page: "/settings/fulfilment/delivery", keywords: "order dates" },
  { label: "Delivery payment methods", page: "/settings/fulfilment/delivery", keywords: "cash on delivery cod card" },
  { label: "Delivery hours", page: "/settings/fulfilment/delivery", keywords: "opening hours" },
  { label: "Delivery time slot gap", page: "/settings/fulfilment/delivery" },
  { label: "Delivery preparation time", page: "/settings/fulfilment/delivery", keywords: "prep" },
  { label: "Estimated delivery time", page: "/settings/fulfilment/delivery", keywords: "eta from to unit" },
  { label: "Send the delivery photo to the customer", page: "/settings/fulfilment/delivery", keywords: "proof driver picture gift" },
  { label: "Same-day order cutoff", page: "/settings/fulfilment/delivery", keywords: "earliest delivery" },
  { label: "Most orders in a time slot", page: "/settings/fulfilment/order-limits", keywords: "capacity maximum limit full busy" },
  { label: "Most orders in a day", page: "/settings/fulfilment/order-limits", keywords: "capacity maximum limit full busy" },
  { label: "Closed dates and holidays", page: "/settings/fulfilment/order-limits", keywords: "closed eid holiday special hours date" },
  { label: "Special dates", page: "/settings/fulfilment/order-limits", keywords: "valentine mother's day 14 february fee cut-off hours" },
  { label: "Notice you need", page: "/settings/fulfilment/order-limits", keywords: "lead time prepare soonest advance" },
  { label: "Minimum order amount", page: "/settings/fulfilment/order-limits", keywords: "smallest order least spend" },
  { label: "Usual way to send an order", page: "/settings/fulfilment/riders", keywords: "rider driver offer all area assign" },
  { label: "Riders accept or decline", page: "/settings/fulfilment/riders", keywords: "offer reason hand back" },
  { label: "Send orders to riders by itself", page: "/settings/fulfilment/riders", keywords: "automatic ready scheduled" },
  { label: "Time to accept", page: "/settings/fulfilment/riders", keywords: "seconds offer nobody again" },
  { label: "Most orders at once per rider", page: "/settings/fulfilment/riders", keywords: "maximum limit active" },
  { label: "Proof of delivery", page: "/settings/fulfilment/riders", keywords: "photo code otp driver" },
  { label: "Arabic for shoppers", page: "/settings/storefront/arabic", keywords: "language translate translation rtl عربي" },
  { label: "First language of the shop", page: "/settings/storefront/arabic", keywords: "arabic english default" },
  { label: "Invoices in English and Arabic", page: "/settings/storefront/arabic", keywords: "bilingual invoice trn" },
  { label: "Pickup payment methods", page: "/settings/fulfilment/pickup", keywords: "cash on pickup card" },
  { label: "Pickup hours", page: "/settings/fulfilment/pickup", keywords: "opening hours" },
  { label: "Pickup time slot gap", page: "/settings/fulfilment/pickup" },
  { label: "Pickup preparation time", page: "/settings/fulfilment/pickup", keywords: "prep" },
  { label: "Delivery zones", page: "/settings/outlets", keywords: "radius fee area map" },
  { label: "Delivery available", page: "/settings/outlets", keywords: "outlet enable" },
  { label: "Pickup available", page: "/settings/outlets", keywords: "outlet enable" },
  { label: "Outlet QR code", page: "/settings/outlets" },
  // Storefront
  { label: "Product display orientation", page: "/settings/storefront/display", keywords: "grid list layout" },
  { label: "Product image zoom", page: "/settings/storefront/display" },
  { label: "Show collection menu", page: "/settings/storefront/display", keywords: "navigation categories" },
  { label: "Social links", page: "/settings/business/online-presence", keywords: "instagram tiktok facebook snapchat youtube" },
  { label: "Meta title and description", page: "/settings/business/seo", keywords: "search engine google" },
  { label: "Sitemap and robots.txt", page: "/settings/business/seo", keywords: "sitemap xml google search console robots index crawl" },
  { label: "AI services may read my shop", page: "/settings/business/seo", keywords: "ai chatgpt claude perplexity gptbot crawler block robots" },
  { label: "Terms and conditions", page: "/settings/business/policy-pages", keywords: "privacy refund shipping legal" },
  { label: "URL redirects", page: "/settings/storefront/redirects", keywords: "301 302 old url migration forward seo moved" },
  { label: "404 report", page: "/settings/storefront/redirects", keywords: "missing page not found broken link" },
  // Team
  { label: "Cashier discount limit", page: "/settings/selling/point-of-sale", keywords: "pos till percent maximum" },
  { label: "Cashier refunds", page: "/settings/selling/point-of-sale", keywords: "pos till return money back" },
  { label: "Till mode", page: "/settings/selling/point-of-sale", keywords: "pos restaurant counter tables floor plan" },
  { label: "Service charge", page: "/settings/selling/point-of-sale", keywords: "pos restaurant percent tip" },
  { label: "Set menus and questions", page: "/settings/selling/point-of-sale", keywords: "pos menu choices extras sides cooked" },
  { label: "Kitchen and bar screens", page: "/settings/selling/point-of-sale", keywords: "pos restaurant kds display station ticket late minutes delivery apps" },
  { label: "Orders from the table", page: "/settings/selling/point-of-sale", keywords: "pos qr code guests phone menu order" },
  { label: "Kiosk", page: "/settings/selling/point-of-sale", keywords: "pos self order screen tablet" },
  { label: "Table booking", page: "/settings/selling/point-of-sale", keywords: "pos restaurant reservation website" },
  { label: "Waiter payments", page: "/settings/selling/point-of-sale", keywords: "pos restaurant staff" },
  { label: "Receipt text", page: "/settings/selling/point-of-sale", keywords: "pos till footer paper print 80 mm" },
  { label: "Staff accounts", page: "/settings/users", keywords: "invite user users roles permissions branch role cashier manager rider owner password switch off" },
  // Security
  { label: "Active sessions", page: "/settings/security", keywords: "devices sign out log out revoke" },
  { label: "Change password", page: "/settings/security", keywords: "breach" },
  { label: "Two-factor authentication", page: "/settings/security", keywords: "2fa totp authenticator app recovery codes" },
  { label: "Require two-factor for all staff", page: "/settings/security", keywords: "2fa mandatory enforce" },
  // Sales channels
  { label: "Shopify", page: "/integrations/sales-channels", keywords: "shopify store link code orders sync" },
  { label: "Deliveroo", page: "/integrations/sales-channels", keywords: "marketplace aggregator orders connection" },
  { label: "Talabat", page: "/integrations/sales-channels", keywords: "marketplace aggregator orders connection" },
  { label: "Unmapped marketplace items", page: "/integrations/sales-channels", keywords: "link product item mapping marketplace" },
  { label: "Marketplace order alerts", page: "/integrations/sales-channels", keywords: "whatsapp accept new order alert" },
  { label: "Google Merchant Center feed", page: "/integrations/google-merchant", keywords: "google shopping product feed xml free listings" },
  // Diagnostics
  { label: "Webhook activity", page: "/settings/diagnostics", keywords: "log delivery payment did it arrive" },
  { label: "Failed jobs", page: "/settings/diagnostics", keywords: "retry dismiss background queue" },
];

export interface SettingsHit {
  label: string;
  href: string;
  // "Fulfilment > Delivery": where it lives, shown beside the result.
  location: string;
  external: boolean;
}

interface IndexRow extends SettingsHit {
  haystack: string;
}

const pageInfo = new Map<string, { page: SettingsPage; group: SettingsGroup }>();
for (const group of SETTINGS_GROUPS) {
  for (const page of group.pages) pageInfo.set(page.href, { page, group });
}

function row(label: string, href: string, extra: string): IndexRow {
  const info = pageInfo.get(href);
  if (!info) throw new Error(`settings-registry: "${label}" points at unregistered page ${href}`);
  const location = info.group.label === info.page.label ? info.page.label : `${info.group.label} > ${info.page.label}`;
  return {
    label,
    href,
    location,
    external: !!info.page.external,
    haystack: `${label} ${extra} ${info.page.label} ${info.group.label}`.toLowerCase(),
  };
}

export const SETTINGS_INDEX: IndexRow[] = [
  ...SETTINGS_GROUPS.flatMap((g) => g.pages.map((p) => row(p.label, p.href, p.description))),
  ...SETTINGS.map((s) => row(s.label, s.page, s.keywords ?? "")),
];

// Every whitespace-separated token must appear somewhere in the row. Rows whose
// own label matches rank above rows matched only through keywords or location.
export function searchSettings(query: string, index: IndexRow[] = SETTINGS_INDEX): SettingsHit[] {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const scored: { hit: IndexRow; score: number }[] = [];
  for (const hit of index) {
    if (!tokens.every((t) => hit.haystack.includes(t))) continue;
    const label = hit.label.toLowerCase();
    scored.push({ hit, score: tokens.every((t) => label.includes(t)) ? 0 : 1 });
  }
  scored.sort((a, b) => a.score - b.score);
  return scored.map(({ hit: { label, href, location, external } }) => ({ label, href, location, external }));
}
