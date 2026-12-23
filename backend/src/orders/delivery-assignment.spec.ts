import { firstName, loadDeliveryAssignments } from './delivery-assignment';
import type { DatabaseService } from '../database/database.service';

function fakeDb(
  slider: unknown[],
  runs: unknown[],
  couriers: unknown[] = [],
): DatabaseService {
  return {
    query: jest.fn((sql: string) =>
      Promise.resolve(
        sql.includes('externaldelivery')
          ? slider
          : sql.includes('channelorder')
            ? couriers
            : runs,
      ),
    ),
  } as unknown as DatabaseService;
}

describe('loadDeliveryAssignments', () => {
  it('first names only, trimmed and capped', () => {
    expect(firstName('  Omar  Khalid ')).toBe('Omar');
    expect(firstName('')).toBeNull();
    expect(firstName(null)).toBeNull();
    expect(firstName('x'.repeat(80))).toHaveLength(40);
  });

  it('builds a Slider rider tag and an in-house driver tag; Slider wins for the same order', async () => {
    const db = fakeDb(
      [
        {
          orderId: 1,
          status: 'in_transit',
          driverName: 'Sara Ali',
          unknownStatus: null,
          failureReason: null,
          codCollectedAt: null,
          codAmount: null,
        },
        {
          orderId: 3,
          status: 'delivered',
          driverName: null,
          unknownStatus: null,
          failureReason: null,
          codCollectedAt: new Date(),
          codAmount: '120.000',
        },
      ],
      [
        { orderId: 2, name: 'Rashid Omar', runStatus: 'dispatched' },
        { orderId: 3, name: 'Should Lose', runStatus: 'draft' },
      ],
    );
    const m = await loadDeliveryAssignments(db, [1, 2, 3, 4]);
    expect(m.get(1)).toEqual({
      kind: 'slider',
      status: 'in_transit',
      riderFirstName: 'Sara',
      unknownStatus: null,
      failureReason: null,
      codCollectedBySlider: null,
    });
    expect(m.get(2)).toEqual({
      kind: 'driver',
      driverFirstName: 'Rashid',
      runStatus: 'dispatched',
      accepted: false,
    });
    expect(m.get(3)).toMatchObject({
      kind: 'slider',
      codCollectedBySlider: { amount: '120', currency: 'AED' },
    });
    expect(m.has(4)).toBe(false);
  });

  it("says when the marketplace's own rider collects the order", async () => {
    const db = fakeDb(
      [],
      [],
      [{ orderId: 9, provider: 'deliveroo', riderStatus: 'rider_arrived' }],
    );
    expect((await loadDeliveryAssignments(db, [9])).get(9)).toEqual({
      kind: 'marketplace',
      provider: 'deliveroo',
      riderStatus: 'rider_arrived',
    });
  });

  it('does not query for an empty page', async () => {
    const db = fakeDb([], []);
    expect((await loadDeliveryAssignments(db, [])).size).toBe(0);
    expect((db.query as jest.Mock).mock.calls).toHaveLength(0);
  });
});
