import type { AuthUser } from "./types";

// Requital's own plans for shops. Mirrors backend/src/billing by hand.
export type Interval = "month" | "year";

export interface PlanPrice {
  id: number;
  interval: Interval;
  currency: string;
  subtotal: number;
  tax: number;
  taxPercent: number;
  total: number;
}
type Quote = Omit<PlanPrice, "id" | "interval">;

export interface BillingPlan {
  id: number;
  name: string;
  description: string | null;
  sortOrder: number;
  orderGuide: number | null;
  features: { key: string; included: boolean }[];
  prices: PlanPrice[];
}

export interface BillingDetails {
  saved: boolean;
  legalName: string;
  email: string;
  extraEmail: string;
  countryCode: string;
  city: string;
  address: string;
  taxId: string;
}
export type BillingDetailsInput = Omit<BillingDetails, "saved"> & { code?: string };

export interface BillingCardInfo {
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
}

export interface BillingInvoice {
  id: number;
  number: string | null;
  paid: boolean;
  currency: string;
  total: number;
  amountDue: number;
  issuedAt: string;
}

export interface BillingOverview {
  testMode: boolean;
  canManage: boolean;
  kind: "legacy" | "trial" | "stripe" | "comp";
  status: "trialing" | "active" | "past_due" | "suspended" | "cancelled";
  plan: { id: number; name: string } | null;
  interval: Interval | null;
  planPriceId: number | null;
  price: Quote | null;
  nextPayment: ({ date: string } & Quote) | null;
  pending: { plan: string; date: string; price: Quote | null } | null;
  trialEndsAt: string | null;
  endsAt: string | null;
  offlineAt: string | null;
  cancelledAt: string | null;
  dataKeptUntil: string | null;
  countryCharged: boolean;
  canPay: boolean;
  vatPercent: number;
  plans: BillingPlan[];
  details: BillingDetails;
  usage: { period: string; used: number; guide: number | null; percent: number | null };
  invoices: BillingInvoice[];
}

export interface BillingChangePreview {
  plan: string;
  interval: Interval;
  price: PlanPrice;
  losing: string[];
  starts: "now" | "period_end";
  date: string;
  dueNow: { currency: string; subtotal: number; tax: number; total: number } | null;
  prorationDate?: number;
  nextDate?: string;
}

export type BillingMessage =
  | { kind: "trial" | "trial_over" | "payment_failed" | "ending"; date: string }
  | { kind: "usage"; date: null; level: number; used: number; guide: number };
export type BillingBanner = { open: false } | { open: true; message: BillingMessage | null };

export const PLAN_PAGE = "/settings/business/plan-billing";

export const longDate = (iso: string | Date) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));

// The same day next month or year; the 31st becomes the last day of a shorter month.
export function plusInterval(from: Date, interval: Interval): Date {
  const d = new Date(from);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + (interval === "year" ? 12 : 1));
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d;
}

export const daysLeft = (iso: string, now = new Date()) =>
  Math.max(0, Math.ceil((new Date(iso).getTime() - now.getTime()) / 86_400_000));
export const inDays = (n: number) => (n === 0 ? "today" : n === 1 ? "in 1 day" : `in ${n} days`);

const FEATURE: Record<string, string> = {
  notify_email: "Order emails to customers",
  notify_customers_whatsapp: "WhatsApp order updates to customers",
  low_stock_digest: "Daily low stock email",
  abandoned_cart_recovery: "Reminders for carts left behind",
  customer_survey: "Survey after delivery",
  auto_deduct_ingredient_stock: "Stock counted as orders are confirmed",
  whatsapp_floating_button: "WhatsApp button in the store",
  product_image_zoom: "Zoom on product photos",
  collection_menu: "Collection menu in the store",
  slider: "Slider couriers",
  marketplace_channels: "Deliveroo and Talabat orders",
  noon_marketplace: "noon marketplace",
  shopify_integration: "Shopify connection",
  udora_integration: "Udora connection",
  phone_otp_register: "Customers sign up by phone",
  email_campaigns: "Email campaigns",
  loyalty: "Loyalty points",
  nomod_payments: "Card payments with Nomod",
  rider_accounts: "Accounts for your own riders",
  point_of_sale: "Point of sale",
};
export const featureName = (key: string) => FEATURE[key] ?? key.replace(/_/g, " ");

// The words of the strip above every page, or null when there is nothing to say.
export function bannerText(m: BillingMessage): { text: string; action: string } {
  switch (m.kind) {
    case "trial":
      return { text: `Your free time ends on ${longDate(m.date)}. Choose a plan to carry on.`, action: "See plans" };
    case "trial_over":
      return { text: `Your free time is over. Choose a plan before ${longDate(m.date)} to keep your store online.`, action: "Choose a plan" };
    case "payment_failed":
      return { text: `We could not take your Requital payment. Pay before ${longDate(m.date)} to keep your store online.`, action: "Pay now" };
    case "ending":
      return { text: `Your Requital plan ends on ${longDate(m.date)}. Your store goes offline then.`, action: "Keep my plan" };
    case "usage":
      return {
        text: `${m.used.toLocaleString("en")} orders this month. Your plan is meant for about ${m.guide.toLocaleString("en")}. Nothing is blocked.`,
        action: "See plans",
      };
  }
}

export const isBillingLocked = (user: Pick<AuthUser, "billingLocked"> | null | undefined) => !!user?.billingLocked;
