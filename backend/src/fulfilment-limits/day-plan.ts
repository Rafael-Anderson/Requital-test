import { dateKeyInTimezone } from '../outlets/outlet-status';
import { generateValidTimeSlots } from '../public/time-slots';
import { zonedTimeToUtc } from '../riders/slot-time';

export type OrderType = 'delivery' | 'pickup';

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

// One row of `fulfilmentlimit`. NULL = not set here, 0 = "no limit" on purpose.
export interface LimitRow {
  outletId: number | null;
  orderType: OrderType;
  maxPerSlot: number | null;
  maxPerDay: number | null;
  leadMinutes: number | null;
  minOrderAmount: string | null;
}

// One row of `fulfilmentday`.
export interface SpecialDayRow {
  outletId: number | null;
  orderType: OrderType;
  day: string;
  name: string | null;
  closed: boolean | null;
  openTime: string | null;
  closeTime: string | null;
  slotMinutes: number | null;
  maxPerSlot: number | null;
  maxPerDay: number | null;
  orderBy: string | null;
  minOrderAmount: string | null;
  feeMode: 'fixed' | 'extra' | null;
  feeAmount: string | null;
}

export interface ShopHours {
  timezone: string;
  deliveryHours: unknown;
  pickupHours: unknown;
  deliveryTimeSlotGapMinutes: number;
  pickupTimeSlotGapMinutes: number;
}

export interface Rules {
  limits: LimitRow[];
  days: SpecialDayRow[];
}

export interface PlannedSlot {
  label: string;
  start: number; // minutes after midnight
  end: number;
}

export interface DayPlan {
  day: string;
  name: string | null;
  closed: boolean;
  // The last moment to order for this day has gone.
  tooLate: boolean;
  maxPerSlot: number | null; // null = no limit
  maxPerDay: number | null;
  minOrder: number | null;
  minimumOfDay: boolean;
  fee: { mode: 'fixed' | 'extra'; amount: string } | null;
  slots: PlannedSlot[];
}

const minutesOf = (time: string): number => {
  const m = /^\s*(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(time);
  if (!m) return NaN;
  let hour = Number(m[1]) % (m[3] ? 12 : 24);
  if (m[3]?.toUpperCase() === 'PM') hour += 12;
  return hour * 60 + Number(m[2]);
};

// Where a stored slot text starts, or null when it does not start with a time.
export function slotStartMinutes(label: string | null): number | null {
  const n = minutesOf(label ?? '');
  return Number.isNaN(n) ? null : n;
}

// The branch's own row wins over the whole shop's, a special day over both.
function first<T>(...values: (T | null | undefined)[]): T | null {
  for (const v of values) if (v !== null && v !== undefined) return v;
  return null;
}
// 0 = "no limit" once the right row is found.
const orNone = (n: number | null) => (n ? n : null);

export function rowsFor(rules: Rules, outletId: number, type: OrderType) {
  const own = rules.limits.find(
    (l) => l.outletId === outletId && l.orderType === type,
  );
  const shop = rules.limits.find(
    (l) => l.outletId === null && l.orderType === type,
  );
  return { own, shop };
}

// How long the shop needs to prepare: its own notice or the longest of the
// products in the cart, whichever is more.
export function leadMinutesFor(
  rules: Rules,
  outletId: number,
  type: OrderType,
  productLead: number,
): number {
  const { own, shop } = rowsFor(rules, outletId, type);
  return Math.max(first(own?.leadMinutes, shop?.leadMinutes) ?? 0, productLead);
}

export function planDay(
  shop: ShopHours,
  rules: Rules,
  outletId: number,
  type: OrderType,
  day: string,
  now: Date,
  opts: { leadMinutes?: number; ignoreClock?: boolean } = {},
): DayPlan {
  const { own, shop: whole } = rowsFor(rules, outletId, type);
  const special = rules.days.filter(
    (d) => d.day === day && d.orderType === type,
  );
  const ownDay = special.find((d) => d.outletId === outletId);
  const shopDay = special.find((d) => d.outletId === null);
  const pick = <K extends keyof SpecialDayRow>(key: K) =>
    first(ownDay?.[key], shopDay?.[key]);

  const hours = (
    type === 'pickup' ? shop.pickupHours : shop.deliveryHours
  ) as Parameters<typeof generateValidTimeSlots>[1];
  const gap =
    pick('slotMinutes') ??
    (type === 'pickup'
      ? shop.pickupTimeSlotGapMinutes
      : shop.deliveryTimeSlotGapMinutes);
  // A calendar day has a weekday whatever the zone.
  const noon = new Date(`${day}T12:00:00Z`);
  const weekday = WEEKDAYS[noon.getUTCDay()];
  const usual = hours?.[weekday];
  const open = pick('openTime');
  const close = pick('closeTime');
  const closedHere = pick('closed');
  const closed = Boolean(closedHere);
  // Hours given for this date open it, also on a weekday that is normally shut.
  const ownHours = open !== null && close !== null;
  const dayHours = {
    open: ownHours ? open : (usual?.open ?? '09:00'),
    close: ownHours ? close : (usual?.close ?? '21:00'),
    closed: closed || (!ownHours && closedHere === null && !!usual?.closed),
  };
  const week = { ...(hours ?? {}), [weekday]: dayHours };
  const orderBy = pick('orderBy');
  const cutoff = orderBy
    ? zonedTimeToUtc(
        orderBy.slice(0, 10),
        minutesOf(orderBy.slice(11)),
        shop.timezone,
      )
    : null;
  const tooLate = !opts.ignoreClock && cutoff !== null && now >= cutoff;

  const from = now.getTime() + (opts.leadMinutes ?? 0) * 60_000;
  const labels = generateValidTimeSlots(
    noon,
    week,
    gap,
    shop.timezone,
    // A clock far in the past skips the "already gone today" filter.
    opts.ignoreClock ? new Date(0) : now,
  );
  const slots = labels
    .map((label) => {
      const [a, b] = label.split(' - ');
      const start = minutesOf(a);
      const end = minutesOf(b);
      return { label, start, end: end <= start ? end + 1440 : end };
    })
    .filter(
      (s) =>
        opts.ignoreClock ||
        !opts.leadMinutes ||
        zonedTimeToUtc(day, s.start, shop.timezone).getTime() >= from,
    );
  const min = Number(
    first(pick('minOrderAmount'), own?.minOrderAmount, whole?.minOrderAmount) ??
      0,
  );
  const mode = pick('feeMode');
  return {
    day,
    name: pick('name'),
    closed: closed || (labels.length === 0 && dayHours.closed),
    tooLate,
    maxPerSlot: orNone(
      first(pick('maxPerSlot'), own?.maxPerSlot, whole?.maxPerSlot),
    ),
    maxPerDay: orNone(
      first(pick('maxPerDay'), own?.maxPerDay, whole?.maxPerDay),
    ),
    minOrder: min > 0 ? min : null,
    minimumOfDay: pick('minOrderAmount') !== null,
    // The amount comes from the same row as the mode, never mixed across rows.
    fee:
      type === 'delivery' && mode
        ? {
            mode,
            amount:
              (ownDay?.feeMode ? ownDay.feeAmount : shopDay?.feeAmount) ?? '0',
          }
        : null,
    slots: closed ? [] : slots,
  };
}

// Orders already on a day: how many, and when each of them is due.
export interface DayLoad {
  total: number;
  // Minutes after midnight, or null for a slot text that names no time.
  at: { start: number | null; count: number }[];
}
export const NO_LOAD: DayLoad = { total: 0, at: [] };

export const inSlot = (load: DayLoad, slot: { start: number; end: number }) =>
  load.at.reduce(
    (n, a) =>
      a.start !== null && a.start >= slot.start && a.start < slot.end
        ? n + a.count
        : n,
    0,
  );

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const todayIn = (timezone: string, now = new Date()) =>
  dateKeyInTimezone(now, timezone);
