import { dateKeyInTimezone } from '../outlets/outlet-status';

// The instant a wall-clock time happens in a time zone. Two passes settle the
// offset around a clock change.
export function zonedTimeToUtc(
  dateKey: string,
  minutes: number,
  timezone: string,
): Date {
  const wall = Date.parse(`${dateKey}T00:00:00Z`) + minutes * 60_000;
  const offset = (at: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
      })
        .formatToParts(new Date(at))
        .map((x) => [x.type, Number(x.value)]),
    );
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - at;
  };
  const first = wall - offset(wall);
  return new Date(wall - offset(first));
}

const START = /^\s*(\d{1,2}):(\d{2})\s*(AM|PM)?/i;

// When a scheduled order's slot starts. A slot is text such as
// "2:00 PM - 3:00 PM" (public/time-slots.ts). null = no date, or a slot that
// does not start with a time: the order is then treated as "now".
export function slotStart(
  deliveryDate: Date | null,
  slot: string | null,
  timezone: string,
): Date | null {
  if (!deliveryDate) return null;
  const m = START.exec(slot ?? '');
  if (!m) return null;
  let hour = Number(m[1]) % (m[3] ? 12 : 24);
  if (m[3]?.toUpperCase() === 'PM') hour += 12;
  return zonedTimeToUtc(
    dateKeyInTimezone(deliveryDate, timezone),
    hour * 60 + Number(m[2]),
    timezone,
  );
}

// The latest a delivery should arrive: the end of its slot, or its start when the
// slot names only one time. null = as soon as possible.
export function slotEnd(
  deliveryDate: Date | null,
  slot: string | null,
  timezone: string,
): Date | null {
  const start = slotStart(deliveryDate, slot, timezone);
  const text = /[-–]\s*(\d{1,2}:\d{2}\s*(?:AM|PM)?)\s*$/i.exec(slot ?? '');
  const end = text && slotStart(deliveryDate, text[1], timezone);
  if (!start || !end) return start;
  // "11:00 PM - 12:00 AM" ends the next day.
  return end < start ? new Date(end.getTime() + 86_400_000) : end;
}

// The start of today, where the shop is.
export const startOfDay = (timezone: string, now = new Date()) =>
  zonedTimeToUtc(dateKeyInTimezone(now, timezone), 0, timezone);
