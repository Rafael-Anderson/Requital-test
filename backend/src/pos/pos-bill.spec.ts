import {
  listPrice,
  listSaved,
  makeBill,
  percentOf,
  withPriceList,
  type BillLineInput,
  type PriceList,
} from './pos-bill';

const vip: PriceList = {
  id: 1,
  name: 'VIP',
  percentOff: 10,
  prices: [
    { productId: 5, variantId: null, price: 80 },
    { productId: 5, variantId: 51, price: 70 },
    { productId: 6, variantId: null, price: 500 },
  ],
};
const line = (over: Partial<BillLineInput>): BillLineInput => ({
  id: 1,
  productId: 1,
  variantId: null,
  customName: null,
  name: 'Roses',
  variantLabel: null,
  quantity: 1,
  unitPrice: '100',
  autoDiscountAmount: null,
  autoCombinable: null,
  taxClassId: null,
  taxRate: 5,
  note: null,
  ...over,
});

describe('prices of a list', () => {
  const at = (
    productId: number,
    full: number,
    today = full,
    variantId: number | null = null,
    currency = 'AED',
  ) => listPrice(vip, { productId, variantId }, full, today, currency);

  it('takes the percent off, rounded in the currency of the shop', () => {
    expect(at(1, 100)).toBe(90);
    expect(at(1, 99.95)).toBe(89.96);
    expect(at(1, 1.255, 1.255, null, 'KWD')).toBe(1.13);
  });
  it('prefers the price of the option, then of the product, over the percent', () => {
    expect(at(5, 100, 100, 51)).toBe(70);
    expect(at(5, 100, 100, 52)).toBe(80);
  });
  it('never asks more than everybody pays', () => {
    expect(at(6, 100)).toBe(100);
  });
  it('does not add up with a sale: the lower price counts', () => {
    expect(at(1, 100, 80)).toBe(80);
    expect(at(1, 100, 95)).toBe(90);
  });
});

describe('a bill on a price list', () => {
  const settings = { currency: 'AED', taxInclusive: true };

  it('changes the products only, and says what it saved', () => {
    const lines = [
      line({ id: 1, quantity: 2 }),
      line({ id: 2, customName: 'Ribbon', unitPrice: '10' }),
      line({ id: 3, unitPrice: '15', parentId: 1 }),
      // On sale for less than the list asks.
      line({ id: 4, unitPrice: '50', autoDiscountAmount: '50' }),
    ];
    const now = withPriceList(lines, vip, 'AED');
    expect(now.map((l) => l.unitPrice)).toEqual(['90', '10', '15', '50']);
    expect(now[0].listFrom).toBe('100');
    expect(now[3].autoDiscountAmount).toBe('50');
    expect(listSaved(lines, now, 'AED')).toBe(20);
    expect(makeBill(now, settings, null).total).toBe('255');
  });
  it('drops the sale from a line that the list makes cheaper', () => {
    const [l] = withPriceList(
      [
        line({
          unitPrice: '95',
          autoDiscountAmount: '5',
          autoCombinable: true,
        }),
      ],
      vip,
      'AED',
    );
    expect(l).toMatchObject({
      unitPrice: '90',
      listFrom: '100',
      autoDiscountAmount: null,
      autoCombinable: null,
    });
  });
});

it('takes a percentage to the coin, and half a coin always goes up', () => {
  expect(percentOf(10.05, 10, 'AED')).toBe(1.01);
  expect(percentOf(1.45, 10, 'AED')).toBe(0.15);
  expect(percentOf(193.2, 12.5, 'AED')).toBe(24.15);
  expect(percentOf(1.0005, 10, 'KWD')).toBe(0.1);
  expect(percentOf(1.005, 50, 'KWD')).toBe(0.503);
  for (let n = 5; n < 60000; n += 10)
    expect(percentOf(n / 100, 10, 'AED')).toBe(Math.round(n / 10) / 100);
});
