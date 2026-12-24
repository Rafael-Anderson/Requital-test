// The staff side of "Send to a rider". Mirrors backend/src/riders.
export type SendMode = "all" | "area" | "direct";

export interface RiderSettings {
  defaultMode: SendMode;
  acceptEnabled: boolean;
  sendAutomatically: boolean;
  acceptSeconds: number;
  ifNobody: "alert" | "again" | "all";
  maxRounds: number;
  maxActiveOrders: number;
  declineReasonRequired: boolean;
  canHandBack: boolean;
  proof: "photo_or_otp" | "photo" | "otp" | "none";
  scheduledLeadMinutes: number;
}
export interface RiderSettingsAnswer {
  shop: RiderSettings;
  branch: Partial<RiderSettings>;
  effective: RiderSettings;
}

export interface RiderOption {
  driverId: number;
  name: string;
  isOnline: boolean;
  lastSeenAt: string | null;
  activeOrders: number;
  coversArea: boolean;
  full: boolean;
}

export type Attention = "nobody" | "handed_back" | "failed";

export interface RiderState {
  orderId: number;
  orderNumber: number;
  blocked: string | null;
  readyAt: string | null;
  area: string | null;
  distanceKm: number | null;
  settings: Pick<RiderSettings, "defaultMode" | "acceptEnabled" | "acceptSeconds">;
  riders: RiderOption[];
  counts: { all: number; area: number };
  offer: {
    id: number;
    mode: SendMode;
    status: "waiting" | "open" | "accepted" | "expired" | "cancelled";
    round: number;
    sendAt: string | null;
    acceptSeconds: number;
    secondsLeft: number | null;
    attention: Attention | null;
    riders: { driverId: number; name: string; status: "offered" | "declined" | "accepted" | "missed"; reason: string | null }[];
  } | null;
  assigned: { driverId: number; name: string; pickedUp: boolean; place: RiderPlace | null } | null;
}

// Where a rider was last seen. Only while a delivery is under way, and only when they share it.
export interface RiderPlace {
  lat: number;
  lng: number;
  accuracy: number | null;
  secondsAgo: number;
}
export interface RiderOnTheWay {
  driverId: number;
  name: string;
  place: RiderPlace | null;
  orders: { orderId: number; orderNumber: number; area: string | null; pickedUpAt: string | null; pin: { lat: number; lng: number } | null }[];
}
export const placeAge = (seconds: number) => (seconds < 60 ? "just now" : `${Math.round(seconds / 60)} min ago`);

export interface LiveOffer {
  id: number;
  orderId: number;
  orderNumber: number;
  outletId: number;
  status: string;
  sendAt: string | null;
  secondsLeft: number | null;
  asked: number;
  declined: number;
  attention: Attention | null;
}

export const ATTENTION_TEXT: Record<Attention, string> = {
  nobody: "No rider accepted",
  handed_back: "Handed back by the rider",
  failed: "Delivery failed",
};

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : (parts[0]?.[1] ?? ""))).toUpperCase();
}

export const riderCount = (n: number) => `${n} ${n === 1 ? "rider" : "riders"}`;

// Can this order go to one of the shop's own riders at all? The server decides
// again; this only keeps a button that would be refused off the screen.
export function canGoToRider(order: {
  orderType: string | null;
  status: string;
  deliveryAssignment?: { kind: string; status?: string } | null;
}): boolean {
  if (order.orderType !== "delivery" || !["preparing", "out_for_delivery"].includes(order.status)) return false;
  const a = order.deliveryAssignment;
  return !a || a.kind === "driver" || (a.kind === "slider" && a.status === "cancelled");
}

// GET /drivers/board. Amounts are one per currency, never added together.
export interface CashHeld {
  currency: string;
  amount: string;
  deliveries: number;
}
export interface BoardRider {
  id: number;
  name: string;
  phone: string;
  active: boolean;
  // null: a driver with no login. They work from the run link.
  userId: number | null;
  invitePending: boolean;
  isOnline: boolean;
  lastSeenAt: string | null;
  outletIds: number[];
  // Empty: every area.
  areas: string[];
  activeOrders: number;
  deliveredToday: number;
  cashHeld: CashHeld[];
}
export interface Handover {
  id: number;
  driverId: number;
  name: string;
  currency: string;
  expected: string;
  received: string;
  difference: string;
  note: string | null;
  receivedBy: string | null;
  createdAt: string;
}
export interface RiderBoard {
  riders: BoardRider[];
  handovers: Handover[];
}
