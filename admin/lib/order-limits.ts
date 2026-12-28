import { usesPanel } from "./access";
import { useEffect, useState } from "react";
import { getShopBasics } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

// How many orders a shop takes, and when (docs/reference/order-limits.md). In every
// number null = not set here (the shop's own number, or nothing) and 0 = no limit.
export type Way = "delivery" | "pickup";
export const WAYS: { value: Way; label: string }[] = [
  { value: "delivery", label: "Delivery" },
  { value: "pickup", label: "Pickup" },
];

export interface LimitValues {
  maxPerSlot: number | null;
  maxPerDay: number | null;
  leadMinutes: number | null;
  minOrderAmount: string | number | null;
}
export interface SpecialDayValues {
  closed: boolean | null;
  openTime: string | null;
  closeTime: string | null;
  slotMinutes: number | null;
  maxPerSlot: number | null;
  maxPerDay: number | null;
  // Shop wall clock, "2027-02-13T18:00".
  orderBy: string | null;
  minOrderAmount: string | number | null;
  feeMode: "fixed" | "extra" | null;
  feeAmount: string | number | null;
}
export type LimitRow = LimitValues & { outletId: number | null; orderType: Way };
export type SpecialDayRow = SpecialDayValues & { outletId: number | null; orderType: Way; day: string; name: string | null };
export interface OrderLimits {
  today: string;
  currency: string;
  limits: LimitRow[];
  days: SpecialDayRow[];
}
export interface SpecialDayInput {
  outletId?: number;
  day: string;
  lastDay?: string;
  name: string | null;
  delivery: SpecialDayValues;
  pickup: SpecialDayValues;
}

export interface DayLoad {
  closed: boolean;
  name: string | null;
  orders: number;
  limit: number | null;
  slots: { slot: string; orders: number; limit: number | null }[];
  // Due that day, but at no time the shop offers.
  otherTimes: number;
}
export interface FullnessAnswer {
  today: string;
  days: ({ day: string } & Record<Way, DayLoad>)[];
}
export interface LimitProblem {
  code: string;
  message: string;
}

export const NO_DAY_VALUES: SpecialDayValues = {
  closed: null,
  openTime: null,
  closeTime: null,
  slotMinutes: null,
  maxPerSlot: null,
  maxPerDay: null,
  orderBy: null,
  minOrderAmount: null,
  feeMode: null,
  feeAmount: null,
};

// Dates are plain "YYYY-MM-DD" in the shop's own calendar, never a moment in this browser's.
const utc = (day: string) => new Date(`${day}T00:00:00Z`);
export const addDays = (day: string, n: number) => new Date(utc(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);
export const dayName = (day: string, long = false) =>
  utc(day).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: long ? "long" : "short", day: "numeric", month: long ? "long" : "short", ...(long ? { year: "numeric" } : {}) });
export const nearDayName = (day: string, today: string) => (day === today ? "Today" : day === addDays(today, 1) ? "Tomorrow" : dayName(day));

export function noticeText(minutes: number): string {
  const of = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (minutes % 1440 === 0) return of(minutes / 1440, "day");
  if (minutes % 60 === 0) return of(minutes / 60, "hour");
  return of(minutes, "minute");
}

export interface SpecialDayGroup {
  from: string;
  to: string;
  name: string | null;
  outletId: number | null;
  delivery: SpecialDayValues;
  pickup: SpecialDayValues;
}

const valuesOf = (row: SpecialDayRow | undefined): SpecialDayValues =>
  row ? (Object.fromEntries(Object.keys(NO_DAY_VALUES).map((k) => [k, row[k as keyof SpecialDayValues] ?? null])) as unknown as SpecialDayValues) : NO_DAY_VALUES;

// A holiday of five days is stored as five dates and shown as one line.
export function groupDays(rows: SpecialDayRow[], outletId: number | null, from: string): SpecialDayGroup[] {
  const mine = rows.filter((r) => r.outletId === outletId && r.day >= from);
  const groups: SpecialDayGroup[] = [];
  for (const day of [...new Set(mine.map((r) => r.day))].sort()) {
    const of = (way: Way) => mine.find((r) => r.day === day && r.orderType === way);
    const next = { name: (of("delivery") ?? of("pickup"))?.name ?? null, delivery: valuesOf(of("delivery")), pickup: valuesOf(of("pickup")) };
    const last = groups.at(-1);
    const same = last && addDays(last.to, 1) === day && JSON.stringify([last.name, last.delivery, last.pickup]) === JSON.stringify([next.name, next.delivery, next.pickup]);
    if (same) last.to = day;
    else groups.push({ from: day, to: day, outletId, ...next });
  }
  return groups;
}

export const daysOf = (g: { from: string; to: string }) => {
  const days: string[] = [];
  for (let d = g.from; d <= g.to; d = addDays(d, 1)) days.push(d);
  return days;
};

// Has the owner set any limit or special date? Everything else that mentions limits
// waits for this, so a shop that never set one sees no change.
export function useOrderLimitsOn(): boolean {
  const { user } = useAuth();
  const [on, setOn] = useState(false);
  const staff = usesPanel(user);
  useEffect(() => {
    if (!staff) return;
    let live = true;
    getShopBasics()
      .then((s) => live && setOn(s.orderLimits === true))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [staff]);
  return staff && on;
}

export const OVER_LIMIT_TEXT: Record<string, string> = {
  staff: "Taken over your limit",
  paid_late: "Paid after its time had filled up. Make room for it or call the customer.",
  payment_link: "Paid by link after its time had filled up. Make room for it or call the customer.",
};
