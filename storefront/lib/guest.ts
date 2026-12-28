// Ordering at a table or at the kiosk, and booking a table. The prices here are only what
// the guest sees: the server works them out again and refuses an order that differs.
import { currencyDecimals } from "./currency";

export interface GuestChoiceGroup {
  id: number;
  name: string;
  min: number;
  max: number;
  choices: { id: number; name: string; price: string }[];
}
export interface GuestProduct {
  id: number;
  name: string;
  about: string | null;
  image: string | null;
  categories: number[];
  price: string | null;
  wasPrice: string | null;
  soldOut: boolean;
  variants: { id: number; label: string; price: string; wasPrice: string | null; soldOut: boolean }[];
  choices: number[];
}
export interface GuestMenuData {
  currency: string;
  taxInclusive: boolean;
  serviceChargePercent: number;
  categories: { id: number; name: string }[];
  choices: GuestChoiceGroup[];
  products: GuestProduct[];
  // At a table.
  table?: string;
  ordering?: boolean;
  asks?: boolean;
  // At the kiosk.
  eatHere?: boolean;
}
export interface GuestLine {
  key: string;
  productId: number;
  variantId?: number;
  name: string;
  about: string[];
  picks: { id: number; quantity: number }[];
  note?: string;
  // One of it, with what was chosen.
  each: number;
  quantity: number;
}
export type GuestState = { key: string; kind: "order" | "bill" | "help"; status: "waiting" | "accepted" | "refused" | "done"; leftOut: number[]; reason: string | null };
export interface GuestOrderBody {
  key: string;
  items: { productId: number; variantId?: number; quantity: number; picks?: { id: number; quantity: number }[]; note?: string }[];
  expectedTotal: number;
}
export interface BookingInfo {
  today: string;
  lastDay: string;
  timezone: string;
  minutes: number;
  asks: boolean;
  outlets: { id: number; name: string; phone: string | null; maxGuests: number }[];
}
export interface MyTable {
  startsAt: string;
  timezone: string;
  guests: number;
  status: "waiting" | "confirmed" | "refused" | "cancelled" | "seated" | "no_show";
  over: boolean;
  outlet: string;
  phone: string | null;
}

export const guestKey = () => (typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, "0")).join("-"));

const factor = (currency: string) => 10 ** currencyDecimals(currency);

/** Adds prices up in fils, so 0.1 + 0.2 is 0.3. */
export function addUp(parts: { price: string | number; quantity: number }[], currency: string): number {
  const f = factor(currency);
  return parts.reduce((n, p) => n + Math.round(Number(p.price) * f) * p.quantity, 0) / f;
}
export const totalOf = (lines: GuestLine[], currency: string) => addUp(lines.map((l) => ({ price: l.each, quantity: l.quantity })), currency);

/** The lowest price of a product, and whether it has others. */
export function fromPrice(p: GuestProduct): { price: string | null; more: boolean } {
  if (!p.variants.length) return { price: p.price, more: false };
  const sorted = p.variants.map((v) => v.price).sort((a, b) => Number(a) - Number(b));
  return { price: sorted[0], more: Number(sorted[sorted.length - 1]) > Number(sorted[0]) };
}

/** The same thing chosen again is one line with a higher number. */
export function addLine(lines: GuestLine[], line: GuestLine): GuestLine[] {
  const same = (l: GuestLine) => JSON.stringify([l.productId, l.variantId, l.picks, l.note]) === JSON.stringify([line.productId, line.variantId, line.picks, line.note]);
  const at = lines.findIndex(same);
  return at < 0 ? [...lines, line] : lines.map((l, i) => (i === at ? { ...l, quantity: Math.min(20, l.quantity + line.quantity) } : l));
}

export function orderBody(key: string, lines: GuestLine[], currency: string): GuestOrderBody {
  return {
    key,
    items: lines.map(({ productId, variantId, quantity, picks, note }) => ({ productId, ...(variantId && { variantId }), quantity, ...(picks.length && { picks }), ...(note && { note }) })),
    expectedTotal: totalOf(lines, currency),
  };
}
