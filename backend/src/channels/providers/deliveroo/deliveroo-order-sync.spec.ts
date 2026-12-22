import { inclusiveVat } from '../../inclusive-vat';
import { mapDeliverooOrder, orderSnapshot } from './deliveroo-order.mapper';

const aed = (fractional: number) => ({ fractional, currency_code: 'AED' });
const item = (over: Record<string, unknown> = {}) => ({
  id: 'it-1',
  pos_item_id: 'rq-1',
  name: 'Roses',
  quantity: 2,
  unit_price: aed(2500),
  total_unit_price: aed(2500),
  modifiers: [],
  ...over,
});
const order = (over: Record<string, unknown> = {}) => ({
  id: 'ae:1',
  status: 'placed',
  items: [item()],
  archived_items: [],
  total_price: aed(5000),
  total_after_substitutions: aed(5000),
  offer_discount: aed(0),
  updated_at_epoch_ms: 10,
  ...over,
});

describe('orderSnapshot', () => {
  it('an unchanged order: its lines and total, nothing retired', () => {
    expect(orderSnapshot(order())).toMatchObject({
      snapshot: {
        lines: [{ externalItemId: 'rq-1', quantity: 2, unitPriceMinor: 2500 }],
        totalMinor: 5000,
        discountMinor: 0,
        changed: false,
      },
      itemIds: ['it-1'],
      retiredIds: [],
      updatedAtMs: 10,
    });
  });

  it('a changed order: the total after the change, and the old ids', () => {
    const s = orderSnapshot(
      order({
        items: [item({ id: 'it-2', quantity: 1 })],
        archived_items: [item()],
        total_after_substitutions: aed(2500),
        updated_at_epoch_ms: undefined,
      }),
    );
    expect(s).toMatchObject({
      snapshot: { totalMinor: 2500, changed: true },
      itemIds: ['it-2'],
      retiredIds: ['it-1'],
      updatedAtMs: null,
    });
  });

  it('a removed item left at quantity 0 is not a line; every item removed is an empty order', () => {
    const s = orderSnapshot(
      order({
        items: [item({ id: 'it-2', quantity: 0 })],
        archived_items: [item()],
        total_after_substitutions: aed(0),
      }),
    );
    expect(s?.snapshot).toMatchObject({ lines: [], totalMinor: 0 });
  });

  it('a changed order without its new total says so instead of using the old one', () => {
    expect(
      orderSnapshot(
        order({
          archived_items: [item({ id: 'it-0' })],
          total_after_substitutions: undefined,
        }),
      )?.snapshot.totalMinor,
    ).toBeNull();
  });

  it('a body without items, or without money, is no snapshot', () => {
    expect(orderSnapshot({ id: 'ae:1', status: 'canceled' })).toBeNull();
    expect(orderSnapshot(order({ items: [] }))).toBeNull();
    expect(orderSnapshot(order({ total_price: undefined }))).toBeNull();
    expect(orderSnapshot(null)).toBeNull();
  });
});

describe('mapDeliverooOrder on an order first seen after a change', () => {
  it('uses what is charged now', () => {
    const o = mapDeliverooOrder(
      order({
        items: [
          item({
            id: 'it-2',
            // Replaced by something dearer that Deliveroo lowered to 20.00.
            unit_price: aed(3000),
            unreduced_total_unit_price: aed(3000),
            total_unit_price: aed(2000),
          }),
          item({ id: 'it-3', quantity: 0 }),
        ],
        archived_items: [item()],
        total_after_substitutions: aed(4000),
      }),
    );
    expect(o.lines).toHaveLength(1);
    expect(o.lines[0].unitPriceMinor).toBe(2000);
    expect(o.totals.totalMinor).toBe(4000);
  });
});

describe('inclusiveVat', () => {
  it('takes the VAT out of the price, per rate, after the discount', () => {
    expect(
      inclusiveVat(
        [
          { amountMinor: 10500, taxRate: 5 },
          { amountMinor: 10500, taxRate: 0 },
        ],
        2100,
        'AED',
      ),
    ).toEqual({ taxAmount: 4.5, lines: [4.5, 0] });
  });

  it('rounds to three decimals in KWD', () => {
    expect(
      inclusiveVat([{ amountMinor: 1000, taxRate: 5 }], null, 'KWD'),
    ).toEqual({ taxAmount: 0.048, lines: [0.048] });
  });

  it('one unknown rate makes it unknown, no lines makes it zero', () => {
    expect(
      inclusiveVat(
        [
          { amountMinor: 100, taxRate: 5 },
          { amountMinor: 100, taxRate: null },
        ],
        null,
        'AED',
      ),
    ).toBeNull();
    expect(inclusiveVat([], null, 'AED')?.taxAmount).toBe(0);
  });
});
