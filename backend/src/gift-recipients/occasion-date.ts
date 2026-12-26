import type { ShopperLanguage } from '../common/request-language';
import { localeFor } from '../common/shopper-text';

import { addDays } from '../fulfilment-limits/day-plan';

const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const two = (n: number) => String(n).padStart(2, '0');

export const isRealDay = (month: number, day: number) =>
  day >= 1 && day <= (DAYS_IN[month - 1] ?? 0);

// The next time a yearly date comes round, from `today` ("YYYY-MM-DD") on.
// 29 February is kept on the 28th in a year without one.
export function nextOccurrence(today: string, month: number, day: number) {
  for (let year = Number(today.slice(0, 4)); ; year++) {
    const leap = new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1;
    const date = `${year}-${two(month)}-${two(month === 2 && day === 29 && !leap ? 28 : day)}`;
    if (date >= today) return { date, year };
  }
}

// Is it time to write? From `before` days ahead up to the day before: a mail on
// the day itself is too late to be useful.
export function reminderDue(
  today: string,
  o: { month: number; day: number; remindDaysBefore: number },
): { date: string; year: number } | null {
  const next = nextOccurrence(today, o.month, o.day);
  return next.date > today && next.date <= addDays(today, o.remindDaysBefore)
    ? next
    : null;
}

export const dayName = (
  month: number,
  day: number,
  language: ShopperLanguage = 'en',
) =>
  language === 'ar'
    ? new Intl.DateTimeFormat(localeFor('ar'), {
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC',
      }).format(new Date(Date.UTC(2024, month - 1, day)))
    : `${day} ${MONTHS[month - 1]}`;
