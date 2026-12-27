import { minorUnitFactor, roundMoney } from '../common/currency-minor-units';

// The billing rules that need no database and no Stripe. Everything here is pure, so
// each rule has a unit test in billing-rules.spec.ts.

export const DAY_MS = 86_400_000;

export type BillingMode = 'test' | 'live';
export type BillingInterval = 'month' | 'year';
export type SubscriptionStatus =
  'trialing' | 'active' | 'past_due' | 'suspended' | 'cancelled';
export type SubscriptionSource = 'legacy' | 'trial' | 'stripe' | 'comp';

// Requital charges only shops in these countries. Another country is added here after an
// accountant has confirmed its tax; until then its shops are never asked to pay, and
// therefore never go offline for not paying.
export const CHARGED_COUNTRIES: readonly string[] = ['AE'];
export const isChargedCountry = (code: string | null | undefined): boolean =>
  !!code && CHARGED_COUNTRIES.includes(code.toUpperCase());

// Used when a plan has no price in the shop's own currency.
export const FALLBACK_CURRENCY = 'USD';
// Data of a shop that left is kept at least this long. Nothing deletes it by itself.
export const KEEP_DATA_DAYS = 90;

export function modeOfKey(key: string | undefined): BillingMode | null {
  if (!key) return null;
  if (/^(sk|rk)_live_/.test(key)) return 'live';
  if (/^(sk|rk)_test_/.test(key)) return 'test';
  return null;
}

// ---- money ----

export interface Quote {
  currency: string;
  subtotal: number;
  tax: number;
  taxPercent: number;
  total: number;
}

// Plan prices are before VAT; VAT is added for a shop in the UAE.
export function quote(
  amount: number,
  currency: string,
  vatPercent: number,
): Quote {
  const subtotal = roundMoney(amount, currency);
  const tax = roundMoney((subtotal * vatPercent) / 100, currency);
  return {
    currency,
    subtotal,
    tax,
    taxPercent: vatPercent,
    total: roundMoney(subtotal + tax, currency),
  };
}

export const fromMinor = (minor: number, currency: string): number =>
  minor / minorUnitFactor(currency);

// Card networks have no third decimal, so a price in KWD, BHD or OMR must end in 0
// (10.250, not 10.255). Refused rather than rounded: the shop would see another amount.
export function priceProblem(amount: number, currency: string): string | null {
  if (!Number.isFinite(amount) || amount <= 0) return 'Enter a price above 0.';
  if (amount > 1_000_000) return 'This price is too high.';
  const minor = amount * minorUnitFactor(currency);
  if (Math.abs(minor - Math.round(minor)) > 1e-6)
    return `This price has too many decimals for ${currency}.`;
  if (minorUnitFactor(currency) === 1000 && Math.round(minor) % 10 !== 0)
    return `Cards cannot be charged a price like this in ${currency}. Make the last decimal 0.`;
  return null;
}

// What one subscription brings in per month, for the monthly income figure.
export const perMonth = (amount: number, interval: string | null): number =>
  interval === 'year' ? amount / 12 : amount;

// ---- changing plan ----

interface PlanChoice {
  planId: number;
  sortOrder: number;
  interval: string;
}

// Moving up, or from monthly to yearly, starts at once. Everything else starts when the
// time already paid for is over, so nobody loses days they bought.
export function changeStarts(
  from: PlanChoice,
  to: PlanChoice,
): 'now' | 'period_end' {
  if (from.interval === 'year' && to.interval === 'month') return 'period_end';
  return to.sortOrder >= from.sortOrder ? 'now' : 'period_end';
}

// ---- reminders ----

export interface NoticeInput {
  status: string;
  source: string;
  trialEndsAt: Date | null;
  pastDueSince: Date | null;
  graceEndsAt: Date | null;
  suspendedSince: Date | null;
  cancelledAt: Date | null;
  cancelAtPeriodEnd: boolean;
}
export type NoticeKind =
  'trial_ending' | 'past_due' | 'suspended' | 'cancelled';
export interface Notice {
  kind: NoticeKind;
  // Part of the job key: one email per stage and unpaid spell.
  stage: string;
  spell: Date;
}

const TRIAL_DAYS_LEFT = [7, 3, 1];
const GRACE_DAYS_LEFT = [11, 7, 3, 1];

// The most urgent message due now, or null. A sweep that was down for days sends only
// this one, never a pile of old ones.
export function noticeDue(row: NoticeInput, now: Date): Notice | null {
  const daysLeft = (at: Date) => (at.getTime() - now.getTime()) / DAY_MS;
  const running =
    (row.source === 'trial' && row.status === 'trialing') ||
    (row.source === 'comp' && row.status === 'active');
  if (running) {
    if (!row.trialEndsAt || row.cancelAtPeriodEnd) return null;
    const left = daysLeft(row.trialEndsAt);
    if (left <= 0) return null;
    const step = [...TRIAL_DAYS_LEFT].reverse().find((d) => left <= d);
    return step
      ? { kind: 'trial_ending', stage: `trial_${step}`, spell: row.trialEndsAt }
      : null;
  }
  if (row.source !== 'trial' && row.source !== 'stripe') return null;
  if (row.status === 'past_due' && row.pastDueSince && row.graceEndsAt) {
    const whole =
      (row.graceEndsAt.getTime() - row.pastDueSince.getTime()) / DAY_MS;
    const left = daysLeft(row.graceEndsAt);
    const step = [...GRACE_DAYS_LEFT]
      .reverse()
      .find((d) => d < whole && left <= d);
    return {
      kind: 'past_due',
      stage: step ? `grace_${step}` : 'start',
      spell: row.pastDueSince,
    };
  }
  if (row.status === 'suspended' && row.suspendedSince) {
    const since = -daysLeft(row.suspendedSince);
    return {
      kind: 'suspended',
      stage: since >= 7 ? 'offline_7' : 'offline',
      spell: row.suspendedSince,
    };
  }
  if (row.status === 'cancelled' && row.cancelledAt) {
    // A cancellation found late (a long outage) is not announced weeks after.
    return -daysLeft(row.cancelledAt) <= 7
      ? { kind: 'cancelled', stage: 'cancelled', spell: row.cancelledAt }
      : null;
  }
  return null;
}

export const addDays = (at: Date, days: number): Date =>
  new Date(at.getTime() + days * DAY_MS);

export const usageShare = (
  used: number,
  guide: number | null,
): number | null => (guide ? Math.floor((used / guide) * 100) : null);
