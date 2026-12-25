// The rider's own side. Mirrors backend/src/riders/rider.service.ts.
import { ApiError } from "./api";

export interface Pin {
  lat: number;
  lng: number;
}
export interface CashHeld {
  currency: string;
  amount: string;
  deliveries: number;
}
export interface RiderMe {
  name: string;
  isOnline: boolean;
  outlets: { id: number; name: string }[];
  areas: string[];
  deliveredToday: number;
  toDo: number;
  cashHeld: CashHeld[];
  timezone: string;
  pushKey: string | null;
}
export interface RiderOffer {
  id: number;
  round: number;
  secondsLeft: number;
  acceptSeconds: number;
  area: string | null;
  branch: { name: string; pin: Pin | null };
  distanceKm: number | null;
  // The neighbourhood, about a kilometre wide. The door comes after accepting.
  areaPin: Pin | null;
  items: number;
  itemName: string | null;
  latestAt: string | null;
  cash: { amount: string; currency: string } | null;
  reasonRequired: boolean;
}
export interface RiderOffers {
  isOnline: boolean;
  stopIds: number[];
  offers: RiderOffer[];
}
export interface RiderOrder {
  id: number;
  orderNumber: number;
  contactName: string;
  contactPhone: string;
  contactIsReceiver: boolean;
  // Empty when the sender asked to stay secret.
  customerName: string;
  giftNote?: string | null;
  address: string;
  street: string | null;
  areaName: string | null;
  deliveryNotes: string | null;
  items: string[];
  deliverable: boolean;
  orderCancelled: boolean;
  cod: { amount: string; currency: string; alreadyCollected: boolean } | null;
  proof: { hasPhoto: boolean; codActive: boolean; codSendsLeft: number };
  pickedUp: boolean;
  canHandBack: boolean;
  proofRequirement: "photo_or_otp" | "photo" | "otp" | "none";
  latestAt: string | null;
  distanceKm: number | null;
  pin: Pin | null;
  branch: { name: string; pin: Pin | null };
}
export interface RiderHistoryItem {
  id: number;
  orderNumber: number;
  area: string | null;
  status: "delivered" | "failed";
  reason: string | null;
  closedAt: string | null;
  cash: { amount: string; currency: string } | null;
  cashHeld: boolean | null;
}
export interface RiderCash {
  held: CashHeld[];
  orders: { id: number; orderNumber: number; area: string | null; deliveredAt: string | null; amount: string; currency: string }[];
  handovers: { id: number; currency: string; expected: string; received: string; note: string | null; createdAt: string }[];
}

export const FAIL_REASONS = ["Customer not answering", "Customer not at the address", "Wrong or unreachable address", "Customer refused the order"];
export const DECLINE_REASONS = ["Too far away", "I have too many orders", "Problem with my vehicle"];
const CLOSED_BY_SHOP: Record<string, string> = {
  handed_back: "You handed it back",
  reassigned: "The shop moved it",
  order_cancelled: "The shop cancelled it",
  run_cancelled: "The shop cancelled it",
  order_changed: "The order changed",
  order_not_deliverable: "The order changed",
};
export const failureText = (reason: string | null) => (reason ? (CLOSED_BY_SHOP[reason] ?? reason) : "Not delivered");

const dayKey = (d: Date, timeZone: string) => d.toLocaleDateString("en-CA", { timeZone });

// "6 pm", "4:30 pm", and with the day in front when it is not today. Always the
// shop's clock: a phone set to another country must not move a delivery.
export function clockTime(at: string | Date, timeZone: string, now = new Date()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).replace(":00", "").replace(/\s/g, " ").toLowerCase();
  return dayKey(d, timeZone) === dayKey(now, timeZone) ? time : `${d.toLocaleDateString("en-US", { timeZone, weekday: "short" })} ${time}`;
}

export function dayName(at: string, timeZone: string, now = new Date()): string {
  const d = new Date(at);
  if (dayKey(d, timeZone) === dayKey(now, timeZone)) return "Today";
  if (dayKey(d, timeZone) === dayKey(new Date(now.getTime() - 86_400_000), timeZone)) return "Yesterday";
  return d.toLocaleDateString("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long" });
}

export const joined = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(", ");

export function andList(names: string[], most = 3): string {
  const shown = names.length > most ? [...names.slice(0, most - 1), `${names.length - most + 1} more`] : names;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : (shown[0] ?? "");
}

// Turn-by-turn in whatever maps app the phone has.
export function navigateUrl(pin: Pin | null, address: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(pin ? `${pin.lat},${pin.lng}` : address)}`;
}

// No answer at all, or the server is restarting: worth asking again. A refusal
// (4xx) is an answer.
export const isNoAnswer = (err: unknown) => !(err instanceof ApiError) || err.status >= 500;

const WAITS = [1000, 2000, 4000, 8000];

// Every rider action can be sent again safely (the server answers a repeat with
// what already happened), so a dropped connection is retried here and never
// becomes a second delivery.
export async function keepTrying<T>(work: () => Promise<T>, onRetry?: () => void): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await work();
    } catch (err) {
      if (!isNoAnswer(err)) throw err;
      if (i === WAITS.length) throw new Error("No connection. Check your signal and try again", { cause: err });
      onRetry?.();
      await new Promise((r) => setTimeout(r, WAITS[i]));
    }
  }
}
