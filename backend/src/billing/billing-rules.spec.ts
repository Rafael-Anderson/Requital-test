import { isBillingSuspension, maySignIn } from '../common/shop-suspension';
import {
  addDays,
  changeStarts,
  fromMinor,
  isChargedCountry,
  modeOfKey,
  noticeDue,
  perMonth,
  priceProblem,
  quote,
  usageShare,
  type NoticeInput,
} from './billing-rules';

const NOW = new Date('2027-03-01T08:00:00Z');
const inDays = (d: number) => addDays(NOW, d);

describe('billing rules', () => {
  it('reads the mode from the key and trusts nothing else', () => {
    expect(
      [
        'sk_test_1',
        'rk_test_1',
        'sk_live_1',
        'rk_live_1',
        'pk_live_1',
        '',
        undefined,
      ].map(modeOfKey),
    ).toEqual(['test', 'test', 'live', 'live', null, null, null]);
  });

  it('charges the UAE only', () => {
    expect(
      ['AE', 'ae', 'SA', 'KW', '', null, undefined].map(isChargedCountry),
    ).toEqual([true, true, false, false, false, false, false]);
  });

  it.each([
    [100, 'AED', 5, 100, 5, 105],
    [99.99, 'AED', 5, 99.99, 5, 104.99],
    [9.75, 'KWD', 5, 9.75, 0.488, 10.238],
    [100, 'USD', 0, 100, 0, 100],
  ])(
    'quotes %d %s with %d%% VAT',
    (amount, currency, vat, subtotal, tax, total) => {
      expect(quote(amount, currency, vat)).toEqual({
        currency,
        subtotal,
        tax,
        taxPercent: vat,
        total,
      });
    },
  );

  it('turns Stripe amounts into money with the right decimals', () => {
    expect([
      fromMinor(10500, 'AED'),
      fromMinor(10238, 'KWD'),
      fromMinor(0, 'USD'),
    ]).toEqual([105, 10.238, 0]);
  });

  it('refuses prices that a card cannot carry', () => {
    expect(priceProblem(99.5, 'AED')).toBeNull();
    expect(priceProblem(10.25, 'KWD')).toBeNull();
    expect(priceProblem(10.255, 'KWD')).toMatch(/last decimal 0/);
    expect(priceProblem(10.005, 'AED')).toMatch(/too many decimals/);
    for (const bad of [0, -1, NaN, Infinity])
      expect(priceProblem(bad, 'AED')).toMatch(/above 0/);
  });

  it('counts a yearly plan as a twelfth per month', () => {
    expect([perMonth(1200, 'year'), perMonth(100, 'month')]).toEqual([
      100, 100,
    ]);
  });

  it('starts an upgrade now and everything else when the paid time is over', () => {
    const p = (planId: number, sortOrder: number, interval: string) => ({
      planId,
      sortOrder,
      interval,
    });
    expect(changeStarts(p(1, 1, 'month'), p(2, 2, 'month'))).toBe('now');
    expect(changeStarts(p(1, 1, 'month'), p(1, 1, 'year'))).toBe('now');
    expect(changeStarts(p(2, 2, 'month'), p(1, 1, 'month'))).toBe('period_end');
    expect(changeStarts(p(1, 1, 'year'), p(2, 2, 'month'))).toBe('period_end');
    expect(changeStarts(p(2, 2, 'month'), p(1, 1, 'year'))).toBe('period_end');
  });

  it('shows a share of the guide only when there is one', () => {
    expect([
      usageShare(9, 3),
      usageShare(299, 300),
      usageShare(5, null),
    ]).toEqual([300, 99, null]);
  });

  describe('reminders', () => {
    const none: NoticeInput = {
      status: 'active',
      source: 'stripe',
      trialEndsAt: null,
      pastDueSince: null,
      graceEndsAt: null,
      suspendedSince: null,
      cancelledAt: null,
      cancelAtPeriodEnd: false,
    };
    const trial = (left: number, over: Partial<NoticeInput> = {}) =>
      noticeDue(
        {
          ...none,
          source: 'trial',
          status: 'trialing',
          trialEndsAt: inDays(left),
          ...over,
        },
        NOW,
      )?.stage;

    it('before a trial ends: 7, 3 and 1 day, only the newest one after a gap', () => {
      expect([14, 7.1, 7, 4, 3, 2, 1, 0.2, 0, -5].map((d) => trial(d))).toEqual(
        [
          undefined,
          undefined,
          'trial_7',
          'trial_7',
          'trial_3',
          'trial_3',
          'trial_1',
          'trial_1',
          undefined,
          undefined,
        ],
      );
    });

    it('not to somebody who already cancelled the trial', () => {
      expect(trial(2, { cancelAtPeriodEnd: true })).toBeUndefined();
    });

    it('never to a legacy shop, whatever its dates say', () => {
      for (const status of [
        'active',
        'trialing',
        'past_due',
        'suspended',
        'cancelled',
      ])
        expect(
          noticeDue(
            {
              ...none,
              source: 'legacy',
              status,
              trialEndsAt: inDays(1),
              pastDueSince: NOW,
              graceEndsAt: inDays(1),
              suspendedSince: NOW,
              cancelledAt: NOW,
            },
            NOW,
          ),
        ).toBeNull();
    });

    it('an unpaid bill: at once, then as the last day comes nearer', () => {
      const stage = (gone: number) =>
        noticeDue(
          {
            ...none,
            status: 'past_due',
            pastDueSince: inDays(-gone),
            graceEndsAt: inDays(14 - gone),
          },
          NOW,
        )?.stage;
      expect([0, 2, 3, 7, 11, 13].map(stage)).toEqual([
        'start',
        'start',
        'grace_11',
        'grace_7',
        'grace_3',
        'grace_1',
      ]);
    });

    it('offline, one week later, and the end of a plan', () => {
      const off = (d: number) =>
        noticeDue(
          { ...none, status: 'suspended', suspendedSince: inDays(-d) },
          NOW,
        )?.stage;
      expect([off(0), off(8)]).toEqual(['offline', 'offline_7']);
      const end = (d: number) =>
        noticeDue(
          { ...none, status: 'cancelled', cancelledAt: inDays(-d) },
          NOW,
        )?.stage;
      expect([end(0), end(30)]).toEqual(['cancelled', undefined]);
    });
  });

  it('only an admin may sign in to a shop that is offline for its plan', () => {
    const off = (reason: string | null) => ({
      suspendedAt: NOW,
      suspensionReason: reason,
    });
    expect([
      maySignIn('admin', off('billing')),
      maySignIn('admin', off('cancelled')),
    ]).toEqual([true, true]);
    expect([
      maySignIn('branch', off('billing')),
      maySignIn('admin', off('platform')),
      maySignIn('admin', off(null)),
    ]).toEqual([false, false, false]);
    expect([
      isBillingSuspension('billing'),
      isBillingSuspension('platform'),
      isBillingSuspension(null),
    ]).toEqual([true, false, false]);
  });
});
