import { computeOrderTotals } from '../public/order-pricing';
import { roundMoney } from '../common/currency-minor-units';
import {
  ageOf,
  cleanTrn,
  depositLines,
  depositOff,
  minorOf,
  orderParts,
  partOf,
  repeatDays,
  share,
  taxGroups,
  trnProblem,
  type Amounts,
} from './company-rules';

const total = (l: { net: number; tax: number }[]) =>
  l.reduce((s, x) => s + x.net + x.tax, 0);

// The same steps OrdersService.create takes, so the numbers are the ones a real order has.
function made(
  currency: string,
  taxInclusive: boolean,
  taxOnDelivery: boolean,
  lines: { price: number; quantity: number; rate: number }[],
  fee: number,
  discount: number,
) {
  const t = computeOrderTotals({
    lines: lines.map((l) => ({
      amount: l.price * l.quantity,
      taxRate: l.rate,
      taxClassId: l.rate,
    })),
    deliveryFee: fee,
    discountAmount: discount,
    taxInclusive,
    taxOnDelivery,
    deliveryTaxRate: 5,
  });
  return {
    order: {
      total: roundMoney(t.total, currency),
      deliveryFee: fee,
      discountAmount: discount,
      taxAmount: roundMoney(t.taxAmount, currency),
      currency,
    },
    items: lines.map((l, i) => ({
      id: i + 1,
      quantity: l.quantity,
      priceAtPurchase: l.price,
      taxClassId: l.rate,
      taxRate: l.rate,
      taxAmount: roundMoney(t.lines[i].taxAmount, currency),
    })),
  };
}

let seed = 7;
const rnd = (n: number) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % n;
};

describe('company sales rules', () => {
  it('reads a tax number however it was typed', () => {
    expect(cleanTrn(' 100-1234 5678 901 2')).toBe('100123456789012');
    expect(cleanTrn('  ')).toBeNull();
  });

  it('knows a good tax number from a bad one, for each country', () => {
    expect(trnProblem('100123456789012', 'AE')).toBeNull();
    expect(trnProblem('10012345678901', 'AE')).toContain('15 digits');
    expect(trnProblem('300123456789013', 'SA')).toBeNull();
    expect(trnProblem('100123456789012', 'SA')).toContain('3');
    expect(trnProblem('OM1234567890', 'OM')).toBeNull();
    expect(trnProblem('GB123456789', 'GB')).toBeNull();
    expect(trnProblem(null, 'AE')).toBeNull();
  });

  it('shares an amount without losing a fils', () => {
    expect(share(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(share(5, [0, 0])).toEqual([0, 0]);
  });

  it('splits any order into lines that add up to its total, in two and three decimals', () => {
    for (let n = 0; n < 600; n++) {
      const currency = n % 2 ? 'KWD' : 'AED';
      const f = currency === 'KWD' ? 1000 : 100;
      const inclusive = rnd(2) === 1;
      const lines = Array.from({ length: 1 + rnd(5) }, () => ({
        price: (1 + rnd(30000)) / f,
        quantity: 1 + rnd(9),
        rate: rnd(3) === 0 ? 0 : 5,
      }));
      const goods = lines.reduce((s, l) => s + l.price * l.quantity, 0);
      const { order, items } = made(
        currency,
        inclusive,
        rnd(2) === 1,
        lines,
        rnd(2) ? 25 : 0,
        rnd(2) ? roundMoney(goods * 0.13, currency) : 0,
      );
      const r = orderParts(order, items, inclusive);
      expect(total(r.parts)).toBe(minorOf(order.total, currency));
      expect(r.parts.reduce((s, p) => s + p.tax, 0)).toBe(
        minorOf(order.taxAmount, currency),
      );
      expect(r.taxInclusive).toBe(inclusive);

      // Invoiced in pieces, the pieces add up to the line again.
      for (const p of r.parts) {
        const soFar: Amounts = { net: 0, tax: 0, discount: 0 };
        let done = 0;
        while (done < p.quantity) {
          const q = 1 + rnd(p.quantity - done);
          const a = partOf(p, q, done, soFar);
          expect(a.net).toBeGreaterThanOrEqual(0);
          soFar.net += a.net;
          soFar.tax += a.tax;
          soFar.discount += a.discount;
          done += q;
        }
        expect(soFar).toEqual({ net: p.net, tax: p.tax, discount: p.discount });
      }

      // A deposit has exactly its amount, and taken off in two goes nothing is left.
      const groups = taxGroups(r.parts);
      const amount = 1 + rnd(minorOf(order.total, currency));
      const deposit = depositLines(amount, groups);
      expect(total(deposit)).toBe(amount);
      const off = depositOff(groups, deposit);
      expect(total(off)).toBe(amount);
      expect(off.reduce((s, x) => s + x.tax, 0)).toBe(
        deposit.reduce((s, x) => s + x.tax, 0),
      );
    }
  });

  it('finds the staff discount a custom order did not save', () => {
    for (const inclusive of [false, true])
      for (let n = 0; n < 300; n++) {
        const lines = Array.from({ length: 1 + rnd(3) }, () => ({
          price: 10 + rnd(200),
          quantity: 1 + rnd(3),
          rate: 5,
        }));
        const goods = lines.reduce((s, l) => s + l.price * l.quantity, 0);
        const off = Math.round(goods * (0.1 + rnd(30) / 100));
        const o = made('AED', inclusive, true, lines, rnd(2) * 10, off);
        const saved = orderParts(o.order, o.items, inclusive);
        const lost = orderParts(
          { ...o.order, discountAmount: null },
          o.items,
          inclusive,
        );
        // Ten percent off and more cannot be mistaken for the tax of 5%.
        expect(lost.taxInclusive).toBe(saved.taxInclusive);
        const sum = (p: typeof saved.parts) =>
          p.reduce((s, x) => s + x.discount, 0);
        expect(Math.abs(sum(lost.parts) - off * 100)).toBeLessThanOrEqual(4);
        expect(total(lost.parts)).toBe(minorOf(o.order.total, 'AED'));
      }
  });

  it('puts money owed in the right group', () => {
    const today = '2026-03-31';
    expect(ageOf('2026-03-31', today)).toBe('notDue');
    expect(ageOf('2026-03-30', today)).toBe('d30');
    expect(ageOf('2026-03-01', today)).toBe('d30');
    expect(ageOf('2026-02-28', today)).toBe('d60');
    expect(ageOf('2026-01-30', today)).toBe('d60');
    expect(ageOf('2026-01-29', today)).toBe('d90');
    expect(ageOf('2025-12-31', today)).toBe('d90');
    expect(ageOf('2025-12-30', today)).toBe('older');
  });

  it('finds the days of a repeating order', () => {
    const weekly = {
      every: 'week' as const,
      everyCount: 2,
      weekdays: [1, 4],
      startsOn: '2026-01-06',
      endsOn: null,
    };
    // Started on a Tuesday: the Monday of that week is over.
    expect(repeatDays(weekly, '2026-01-01', '2026-01-31')).toEqual([
      '2026-01-08',
      '2026-01-19',
      '2026-01-22',
    ]);
    const monthly = {
      every: 'month' as const,
      everyCount: 1,
      weekdays: [],
      startsOn: '2026-01-31',
      endsOn: '2026-04-30',
    };
    expect(repeatDays(monthly, '2026-01-01', '2026-12-31')).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
    ]);
  });
});
