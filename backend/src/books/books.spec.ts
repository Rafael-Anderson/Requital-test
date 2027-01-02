import {
  convert,
  difference,
  merge,
  monthsDone,
  shareOut,
  straightLine,
  totalOf,
  type Line,
} from './book-lines';
import { orderLines, type OrderFacts } from './order-doc';
import { emptyStock, stockIn, stockOut } from './stock-value';

let seed = 11;
const rnd = (n: number) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % n;
};
const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));
const maybe = <T>(x: T): T[] => (rnd(2) ? [x] : []);

// Any order that can exist, and some that cannot.
function anyOrder(): OrderFacts {
  const parts = Array.from({ length: 1 + rnd(4) }, (_, i) => {
    const net = rnd(50_000);
    return {
      role: (['sales', 'sales', 'delivery', 'service'] as const)[i],
      net,
      discount: rnd(3) ? 0 : rnd(5_000),
      tax: rnd(4) ? Math.round(net * 0.05) : 0,
      taxKind: 'standard',
      taxRate: 5,
      giftCard: i === 0 && !rnd(6),
    };
  });
  const total = parts.reduce((n, p) => n + p.net + p.tax, 0);
  const at = rnd(20);
  const some = () => rnd(Math.max(total, 1));
  return {
    id: 1,
    number: 1,
    outletId: 1,
    customerId: rnd(2) ? 5 : null,
    companyId: rnd(5) ? null : 9,
    labelId: null,
    currency: 'AED',
    createdAt: day(at),
    cancelled: !rnd(5),
    deliveredAt: rnd(3) ? day(at + rnd(5)) : null,
    parts,
    cardsSold: parts[0].giftCard ? parts[0].net : 0,
    giftCardUsed: rnd(4) ? 0 : some(),
    storeCreditUsed: maybe({ amount: some(), at: day(at) }),
    moneyIn: maybe({
      to: 'gateway' as const,
      detail: 'stripe',
      amount: some(),
      extra: rnd(3) - 1,
      at: day(at + rnd(8)),
    }),
    returns: maybe(0).map(() => {
      const amount = some();
      const money = rnd(2) ? rnd(amount + 1) : 0;
      return {
        id: 3,
        at: day(at + rnd(10)),
        amount,
        tax: rnd(2) ? null : Math.round(amount / 21),
        toGiftCard: 0,
        toStoreCredit: rnd(2) ? amount - money : 0,
        money: money
          ? [
              {
                to: 'cash' as const,
                detail: null,
                amount: money,
                extra: rnd(3) - 1,
              },
            ]
          : [],
      };
    }),
    moneyBack: maybe({
      to: 'gateway' as const,
      detail: 'stripe',
      amount: some(),
      at: day(at + rnd(10)),
    }),
    unsorted: false,
  };
}

describe('the books, over random cases', () => {
  it('gives debits that equal credits for any order, on any day', () => {
    for (let n = 0; n < 20_000; n++) {
      const o = anyOrder();
      for (const d of [0, 10, 40]) {
        const lines = orderLines(o, day(d));
        expect(totalOf(lines)).toBe(0);
        expect(lines.every((l) => Number.isInteger(l.amount) && l.amount)).toBe(
          true,
        );
      }
    }
  });

  it('gets from any state to any other in one entry that adds up', () => {
    for (let n = 0; n < 5_000; n++) {
      const [x, y] = [anyOrder(), anyOrder()].map((o) =>
        orderLines(o, day(60)),
      );
      const step = difference(y, x);
      expect(totalOf(step)).toBe(0);
      expect(difference(y, merge([...x, ...step]))).toEqual([]);
      // Nothing to do the second time.
      expect(difference(x, x)).toEqual([]);
    }
  });

  it('still adds up in another currency', () => {
    for (let n = 0; n < 5_000; n++) {
      const rate = (1 + rnd(99_999)) / 10_000;
      const lines = convert(
        orderLines(anyOrder(), day(60)),
        rate,
        [0.1, 1, 10][rnd(3)],
      );
      expect(totalOf(lines)).toBe(0);
      // What is left from rounding is never more than half a unit for each line.
      const left = lines.find((l) => l.to === 'exchange')?.amount ?? 0;
      expect(Math.abs(left)).toBeLessThanOrEqual(lines.length);
    }
  });

  it('shares an amount without losing a unit', () => {
    for (let n = 0; n < 5_000; n++) {
      const amount = rnd(100_000) - 50_000;
      const parts = shareOut(
        amount,
        Array.from({ length: 1 + rnd(6) }, () => rnd(1000)),
      );
      expect(parts.reduce((a, b) => a + b, 0)).toBe(amount);
    }
    expect(shareOut(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(shareOut(5, [])).toEqual([]);
  });

  it('spreads a cost so the last month takes what is left', () => {
    expect([1, 2, 3].map((n) => straightLine(10_000, 3, n))).toEqual([
      3333, 6666, 10_000,
    ]);
    expect(monthsDone('2026-01', 12, '2026-01-30')).toBe(0);
    expect(monthsDone('2026-01', 12, '2026-01-31')).toBe(1);
    expect(monthsDone('2026-02', 12, '2026-02-28')).toBe(1);
    expect(monthsDone('2026-01', 2, '2030-01-01')).toBe(2);
  });

  it('keeps lines with another tag apart', () => {
    const l = (amount: number, outletId: number): Line => ({
      to: 'sales',
      amount,
      outletId,
    });
    expect(merge([l(1, 1), l(2, 2), l(3, 1), l(-2, 2)])).toEqual([l(4, 1)]);
  });
});

describe('what stock is worth', () => {
  it('never loses a unit between the goods and what they cost', () => {
    for (let n = 0; n < 3_000; n++) {
      let s = emptyStock();
      let booked = 0;
      let late = 0;
      let pieces = 0;
      for (let i = 0; i < 25; i++) {
        const q = 1 + rnd(20);
        const r = rnd(2) ? stockIn(s, q, q * (100 + rnd(900))) : stockOut(s, q);
        pieces += r.next.quantity - s.quantity;
        s = r.next;
        booked += r.step.value ?? 0;
        late += r.step.late;
      }
      // What went in, less what went out, less what turned out dearer, is what is there.
      expect(booked - late).toBe(s.value);
      expect(pieces).toBe(s.quantity);
      if (s.quantity === 0) expect(s.value).toBe(0);
    }
  });

  it('takes the average, not the last price', () => {
    let s = stockIn(emptyStock(), 20, 80_000).next;
    s = stockIn(s, 30, 114_000).next;
    expect(s.average).toBe(3880);
    expect(stockOut(s, 2).step.value).toBe(-7760);
  });

  it('says it does not know, and never zero', () => {
    const s = stockIn(emptyStock(), 5, null).next;
    expect(s).toMatchObject({ quantity: 5, unknown: 5, average: null });
    expect(stockOut(s, 2).step).toEqual({ value: null, unknown: 2, late: 0 });
  });

  it('puts the cost right when goods were sold before they came in', () => {
    // Two sold at the old average of 40, and then ten come in at 50.
    let s = stockIn(emptyStock(), 1, 4000).next;
    s = stockOut(s, 3).next;
    expect(s).toMatchObject({ quantity: -2, value: -8000 });
    const r = stockIn(s, 10, 50_000);
    expect(r.step.late).toBe(2000);
    expect(r.next).toMatchObject({ quantity: 8, value: 40_000, average: 5000 });
  });
});
