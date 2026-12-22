import { mapDeliverooOrder } from './deliveroo-order.mapper';
import { prepStateItems } from './deliveroo-channel.provider';
import { refusalMessage } from './deliveroo-refusals';
import { pickingOrderInfo, summarizeEvent } from './deliveroo-retail';

const money = { fractional: 1000, currency_code: 'AED' };
const order = (extra: object = {}) => ({
  id: 'ord-1',
  display_id: '12',
  location_id: '101',
  status: 'placed',
  placed_at: '2026-12-22T10:00:00Z',
  asap: true,
  items: [
    {
      id: 'it-1',
      pos_item_id: 'rq-1',
      name: 'Roses',
      quantity: 1,
      unit_price: money,
      total_price: money,
      menu_unit_price: money,
      modifiers: [],
      barcodes: ['6290000000017'],
    },
  ],
  subtotal: money,
  total_price: money,
  ...extra,
});

describe('refusalMessage', () => {
  it('explains a known code, in either case, and keeps the reference', () => {
    expect(refusalMessage(422, { error: { code: 'ORDER_NOT_PICKABLE' } })).toBe(
      'The order is already accepted, rejected or cancelled at Deliveroo (422, ORDER_NOT_PICKABLE)',
    );
    expect(refusalMessage(422, { error: { code: 'archived_item' } })).toMatch(
      /^That item was already changed/,
    );
  });

  it("prefers the item's own problem", () => {
    expect(
      refusalMessage(400, {
        error: {
          code: 'bad_request',
          errors: [{ code: 'invalid_final_quantity' }],
        },
      }),
    ).toBe(
      'The new quantity must be lower than the ordered quantity (400, invalid_final_quantity)',
    );
  });

  it('falls back to the status and never repeats free text from the answer', () => {
    expect(
      refusalMessage(503, { error: { message: 'secret stack', code: 'a b' } }),
    ).toBe('Deliveroo has a problem on its side. Try again in a minute (503)');
    expect(refusalMessage(422, null)).toMatch(/not valid for this order/);
  });
});

describe('Picking orders', () => {
  it('a customer pickup is told apart from one a rider collects', () => {
    expect(mapDeliverooOrder(order()).handover).toBe('marketplace_courier');
    expect(mapDeliverooOrder(order({ order_type: 'delivery' })).handover).toBe(
      'marketplace_courier',
    );
    expect(mapDeliverooOrder(order({ order_type: 'pickup' })).handover).toBe(
      'customer_pickup',
    );
  });

  it("uses Deliveroo's own deadline when the order has one", () => {
    const eta = [
      { type: 'start_picking_by', timestamp: '2026-12-22T10:10:00Z' },
      { type: 'end_picking_by', timestamp: '2026-12-22T10:40:00Z' },
    ];
    expect(mapDeliverooOrder(order({ eta })).acceptBy).toBe(
      '2026-12-22T10:40:00.000Z',
    );
  });

  it('reads the just-in-time fields and the barcode', () => {
    const info = pickingOrderInfo({
      order: order({
        rider_assignment_flow: 'JUST_IN_TIME',
        prepare_for: '2026-12-22T10:32:22',
        nmt_minutes_added: 4,
      }),
    });
    expect(info).toMatchObject({
      riderFlow: 'JUST_IN_TIME',
      prepareFor: '2026-12-22T10:32:22.000Z',
      moreTimeMinutes: 4,
    });
    expect(info?.items[0].barcode).toBe('6290000000017');
    expect(pickingOrderInfo({ order: order() })).toMatchObject({
      riderFlow: null,
      prepareFor: null,
      moreTimeMinutes: null,
    });
  });
});

describe('several riders', () => {
  const event = (riders: [string, string?][]) =>
    summarizeEvent('riders', {
      event: 'rider.status_update',
      body: {
        order_id: 'ord-1',
        riders: riders.map(([status, eta]) => ({
          full_name: 'Deliveroo Rider',
          estimated_arrival_time: eta,
          status_log: [{ status, at: '2026-12-22T10:00:00Z' }],
        })),
      },
    });

  it('follows the earliest one still coming', () => {
    expect(
      event([
        ['rider_assigned', '2026-12-22T10:50:00Z'],
        ['rider_arrived', '2026-12-22T10:40:00Z'],
      ]),
    ).toMatchObject({
      riderStatus: 'rider_arrived',
      riderEta: '2026-12-22T10:40:00.000Z',
      riderFirstName: null,
      allCollected: false,
    });
  });

  it('is collected only when every rider still on the order has left', () => {
    expect(
      event([['rider_in_transit'], ['rider_checked_in']]).allCollected,
    ).toBe(false);
    expect(
      event([['rider_in_transit'], ['rider_unassigned']]).allCollected,
    ).toBe(true);
    expect(event([['rider_unassigned']]).allCollected).toBe(false);
    expect(event([]).allCollected).toBe(false);
  });
});

describe('prepStateItems', () => {
  it('reads the order and the single item answer, and survives anything else', () => {
    const item = {
      item_id: 'it-1',
      prep_state: 'PREP_STATE_FULFILLED',
      fulfilled_quantity: 1,
      original_quantity: 2,
    };
    expect(prepStateItems({ items: [item] })).toEqual(prepStateItems({ item }));
    expect(prepStateItems({ item })[0]).toMatchObject({
      itemId: 'it-1',
      fulfilled: 1,
      original: 2,
      amendment: null,
    });
    expect(prepStateItems(null)).toEqual([]);
    expect(prepStateItems('nope')).toEqual([]);
  });
});
