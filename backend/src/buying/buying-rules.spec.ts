import {
  checkLine,
  checkResult,
  lineMoney,
  partOfLine,
  pickPrice,
  sameNumber,
  shopDay,
  split,
  suggestedQuantity,
  taxOn,
  toUnits,
  type CheckedLine,
  type PriceRow,
} from './buying-rules';

describe('buying sums', () => {
  it('takes the box price, not the rounded price of one stem', () => {
    // 12 boxes of 30 at 100: 1200, although one stem is 3.3333.
    expect(lineMoney(12, 100, 0, 'AED')).toBe(1200);
    expect(lineMoney(3, 9.99, 12.5, 'AED')).toBe(26.22);
    expect(lineMoney(3, 1.2345, 0, 'KWD')).toBe(3.704);
    expect(taxOn(0.1, 5, 'AED')).toBe(0.01);
    expect(taxOn(1.23, 5, 'KWD')).toBe(0.062);
  });

  it('parts of a line add up to the line', () => {
    const parts = [
      [0, 7],
      [7, 11],
      [11, 30],
    ].map(([a, b]) => partOfLine(100, 30, a, b, 'AED'));
    expect(parts).toEqual([23.33, 13.34, 63.33]);
    expect(Math.round(parts.reduce((a, b) => a + b, 0) * 100)).toBe(10000);
    // Going back is the same money the other way round.
    expect(partOfLine(100, 30, 11, 7, 'AED')).toBe(-13.34);
  });

  it('shares freight without losing a fils', () => {
    expect(split(10, [1, 1, 1], 'AED')).toEqual([3.34, 3.33, 3.33]);
    expect(split(1, [100, 0, 50], 'KWD')).toEqual([0.667, 0, 0.333]);
    expect(split(5, [0, 0], 'AED')).toEqual([2.5, 2.5]);
    for (let n = 0; n < 200; n++) {
      const w = Array.from({ length: 1 + (n % 9) }, () => Math.random() * 100);
      const amount = Math.round(Math.random() * 100000) / 100;
      const sum = split(amount, w, 'AED').reduce(
        (a, b) => a + Math.round(b * 100),
        0,
      );
      expect(sum).toBe(Math.round(amount * 100));
    }
  });

  const price = (o: Partial<PriceRow>): PriceRow => ({
    id: 1,
    supplierId: 1,
    ingredientId: 1,
    unitName: null,
    unitFactor: 1,
    minQuantity: 1,
    price: 5,
    discountPercent: 0,
    currency: 'AED',
    leadTimeDays: null,
    validFrom: null,
    validTo: null,
    ...o,
  });

  it('finds the price for the quantity and the day', () => {
    const rows = [
      price({ id: 1, price: 5 }),
      price({ id: 2, price: 4, minQuantity: 10 }),
      price({ id: 3, price: 1, minQuantity: 10, validTo: '2026-01-31' }),
      price({ id: 4, price: 1, currency: 'USD' }),
      price({ id: 5, price: 90, unitFactor: 30, unitName: 'box' }),
    ];
    const at = (stockQuantity: number, extra = {}) =>
      pickPrice(rows, {
        stockQuantity,
        day: '2026-06-01',
        currency: 'AED',
        ...extra,
      })?.id;
    expect(at(9, { unitFactor: 1 })).toBe(1);
    expect(at(10, { unitFactor: 1 })).toBe(2);
    expect(at(60, { unitFactor: 30 })).toBe(5);
    expect(
      pickPrice(rows, {
        stockQuantity: 10,
        day: '2026-01-15',
        currency: 'AED',
        unitFactor: 1,
      })?.id,
    ).toBe(3);
    expect(
      pickPrice(rows, { stockQuantity: 1, day: '2026-01-15', currency: 'EUR' }),
    ).toBeNull();
  });

  const line = (o: Partial<CheckedLine>): CheckedLine => ({
    description: 'Rose',
    ordered: 100,
    received: 100,
    billed: 100,
    policy: 'received',
    closed: false,
    orderPrice: 2,
    billPrice: 2,
    ...o,
  });
  const verdict = (o: Partial<CheckedLine>, tol = 0) =>
    checkResult(checkLine(line(o), tol));

  it('says pay, wait or look', () => {
    expect(verdict({})).toBe('pay');
    expect(verdict({ received: 60 })).toBe('wait');
    expect(verdict({ received: 60, policy: 'ordered' })).toBe('pay');
    expect(verdict({ received: 60, closed: true })).toBe('look');
    expect(verdict({ billed: 101 })).toBe('look');
    // More arrived than was ordered and it was kept: it may be billed.
    expect(verdict({ received: 105, billed: 105 })).toBe('pay');
    expect(verdict({ billPrice: 2.1 })).toBe('look');
    expect(verdict({ billPrice: 2.1 }, 5)).toBe('pay');
    expect(verdict({ billPrice: 1.9 })).toBe('look');
    expect(verdict({ orderPrice: 3.33333333, billPrice: 3.3333 })).toBe('pay');
  });

  it('suggests from sales, less what is there and coming', () => {
    const n = { sold: 280, days: 28, cover: 7, stock: 20, onOrder: 10 };
    expect(suggestedQuantity(n)).toBe(40);
    expect(suggestedQuantity({ ...n, stock: 100 })).toBe(0);
    expect(suggestedQuantity({ ...n, sold: 0, stock: 0, onOrder: 0 })).toBe(0);
    expect(suggestedQuantity({ ...n, stock: -5, onOrder: 0 })).toBe(70);
    expect(toUnits(40, 30)).toBe(2);
  });

  it('reads the same bill number however it is typed', () => {
    expect(sameNumber('INV 0012')).toBe(sameNumber('inv-0012'));
  });

  it('knows the day at the shop', () => {
    expect(shopDay('Asia/Dubai', new Date('2026-12-29T21:00:00Z'))).toBe(
      '2026-12-30',
    );
  });
});
