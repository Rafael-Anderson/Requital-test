// When a table can be booked, and which one. No database here, so every rule has a test.
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

interface DayHours {
  open: string;
  close: string;
  closed: boolean;
}

export const STEP_MINUTES = 30;
// Nobody is seated in the last hour.
export const LAST_BEFORE_CLOSE = 60;

const minutesOf = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};

// The moment a wall clock in this timezone shows `minutes` after midnight of `day`.
// More than a day is allowed: 25:00 is one o'clock in the night after.
export function instantAt(day: string, minutes: number, timezone: string) {
  const [y, m, d] = day.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, 0, minutes);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  });
  const offset = (at: number) => {
    const p = Object.fromEntries(
      parts.formatToParts(at).map((x) => [x.type, Number(x.value)]),
    );
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - at;
  };
  // Twice: the first guess can sit on the other side of a clock change.
  return new Date(wall - offset(wall - offset(wall)));
}

export function hoursOf(hours: unknown, day: string): DayHours | null {
  if (!hours || typeof hours !== 'object') return null;
  const key = WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];
  const h = (hours as Record<string, DayHours | undefined>)[key];
  return h && !h.closed && h.open && h.close ? h : null;
}

// Every half hour from opening, until an hour before closing.
export function bookingTimes(
  day: string,
  hours: unknown,
  timezone: string,
  notBefore: Date,
): Date[] {
  const h = hoursOf(hours, day);
  if (!h) return [];
  const open = minutesOf(h.open);
  const close = minutesOf(h.close);
  // Open past midnight.
  const end = close <= open ? close + 24 * 60 : close;
  const out: Date[] = [];
  for (let at = open; at <= end - LAST_BEFORE_CLOSE; at += STEP_MINUTES) {
    const when = instantAt(day, at, timezone);
    if (when >= notBefore) out.push(when);
  }
  return out;
}

export interface TableForBooking {
  id: number;
  seats: number;
}
export interface Held {
  tableId: number | null;
  startsAt: Date;
  endsAt: Date;
}

// The smallest free table that fits, or null.
export function freeTable(
  tables: TableForBooking[],
  held: Held[],
  startsAt: Date,
  endsAt: Date,
  guests: number,
): number | null {
  const busy = new Set(
    held
      .filter((h) => h.startsAt < endsAt && h.endsAt > startsAt)
      .map((h) => h.tableId),
  );
  return (
    tables
      .filter((t) => t.seats >= guests && !busy.has(t.id))
      .sort((a, b) => a.seats - b.seats || a.id - b.id)[0]?.id ?? null
  );
}
