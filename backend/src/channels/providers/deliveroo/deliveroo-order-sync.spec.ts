import { inclusiveVat } from '../../inclusive-vat';
import {
  hasItemIds,
  mapDeliverooOrder,
  orderSnapshot,
} from './deliveroo-order.mapper';
import {
  splitMissing,
  totalWithoutAnswer,
} from './deliveroo-order-sync.service';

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

describe('hasItemIds', () => {
  const noId = item({ id: undefined });
  it('every live item needs one', () => {
    expect(hasItemIds(order())).toBe(true);
    expect(hasItemIds(order({ items: [noId] }))).toBe(false);
    expect(hasItemIds(order({ items: [item(), noId] }))).toBe(false);
    expect(
      hasItemIds(order({ items: [item(), { ...noId, quantity: 0 }] })),
    ).toBe(true);
    expect(hasItemIds(order({ items: [] }))).toBe(true);
  });
});

describe('what the sandbox answers to a change (2026-12-23)', () => {
  // Only the changed item under its old id, no new totals, time 0.
  const answer = (over: Record<string, unknown> = {}) =>
    order({
      total_price: aed(1700),
      total_after_substitutions: aed(0),
      substituted_items_total: aed(1700),
      partners_final_order_total: { currency_code: '', fractional: 0 },
      updated_at_epoch_ms: 0,
      ...over,
    });

  it('time 0 is unknown, and the missing items are not said to be gone', () => {
    expect(orderSnapshot(answer())).toMatchObject({
      snapshot: { totalMinor: 1700, changed: false },
      retiredIds: [],
      updatedAtMs: null,
    });
  });

  it('a total of 0 with items left is unknown, not free', () => {
    expect(
      orderSnapshot(answer({ archived_items: [item({ id: 'it-0' })] }))
        ?.snapshot.totalMinor,
    ).toBeNull();
  });

  it('an empty list counts only as the answer to our own change', () => {
    expect(orderSnapshot(answer({ items: [] }))).toBeNull();
    expect(orderSnapshot(answer({ items: [] }), true)?.snapshot.lines).toEqual(
      [],
    );
  });

  it('an item that names what it stands for retires that id', () => {
    expect(
      orderSnapshot(order({ items: [item({ id: 'n', amends: { id: 'o' } })] }))
        ?.retiredIds,
    ).toEqual(['o']);
  });
});

describe('splitMissing', () => {
  const i = (id: string, plu: string | null, name = 'x') => ({
    id,
    plu,
    name,
    quantity: 1,
    barcode: null,
  });
  const run = (
    stored: ReturnType<typeof i>[],
    incoming: ReturnType<typeof i>[],
    said: string[] = [],
    asked: { id: string; quantity: number; leaves: boolean }[] = [],
  ) => {
    const r = splitMissing(
      stored,
      incoming,
      incoming.map((x) => x.id),
      said,
      asked,
    );
    return [r.kept.map((x) => x.id), r.gone];
  };

  it('keeps an item a reply only leaves out', () => {
    expect(run([i('a', '1'), i('b', '2')], [i('a', '1')])).toEqual([['b'], []]);
  });

  it('lets one go that Deliveroo names, that we asked to remove, or that came back under a new id', () => {
    const stored = [i('a', '1'), i('b', '2')];
    expect(run(stored, [i('a', '1')], ['b'])).toEqual([[], ['b']]);
    expect(
      run(stored, [i('a', '1')], [], [{ id: 'b', quantity: 1, leaves: true }]),
    ).toEqual([[], ['b']]);
    expect(run(stored, [i('a', '1'), i('c', '2')])).toEqual([[], ['b']]);
    // A lower quantity is not leaving.
    expect(
      run(stored, [i('a', '1')], [], [{ id: 'b', quantity: 1, leaves: false }]),
    ).toEqual([['b'], []]);
  });

  it('one new line of a product stands for one old line of it', () => {
    const two = [i('a', '1'), i('b', '1')];
    expect(run(two, [i('c', '1')])).toEqual([['b'], ['a']]);
    // Deliveroo said which one: the other stays.
    expect(run(two, [i('c', '1')], ['b'])).toEqual([['a'], ['b']]);
  });

  it('items without a product code are compared by name', () => {
    expect(
      run([i('a', null, 'Card'), i('b', null, 'Bow')], [i('c', null, 'Bow')]),
    ).toEqual([['a'], ['b']]);
  });
});

describe('totalWithoutAnswer', () => {
  it('moves with the goods, and stays when the old total never covered them', () => {
    expect(totalWithoutAnswer(9600, 9600, 7100, 0)).toBe(7100);
    expect(totalWithoutAnswer(9000, 9600, 7100, 600)).toBe(6500);
    // 17.00 for goods worth 51.00: the sandbox ignores quantities.
    expect(totalWithoutAnswer(1700, 5100, 4300, 0)).toBe(1700);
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
