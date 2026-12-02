import type { RowDataPacket } from 'mysql2/promise';
import type { DatabaseService } from '../database/database.service';

// Who is taking an order to the customer, for the compact tag on the order
// board and the order detail. Rider/driver FIRST NAME only on the board (the
// full name and phone are in the Slider tracking popup / the run).
export type DeliveryAssignment =
  | {
      kind: 'slider';
      // The stored Slider status (searching_rider .. delivered / cancelled).
      status: string;
      riderFirstName: string | null;
      // Slider reported a status this code does not know (shown, not mapped).
      unknownStatus: string | null;
      failureReason: string | null;
      // Cash on delivery recorded as collected by the Slider rider.
      codCollectedBySlider: { amount: string | null; currency: 'AED' } | null;
    }
  | {
      kind: 'driver';
      driverFirstName: string;
      // The delivery run's state: draft (assigned, not sent), dispatched,
      // in_progress.
      runStatus: string;
    };

export function firstName(name: string | null | undefined): string | null {
  const t = (name ?? '').trim();
  if (!t) return null;
  return t.split(/\s+/)[0].slice(0, 40);
}

// One query each for the Slider rows and the live delivery-run stops of a page
// of orders. Slider wins when an order somehow has both (a live run is the
// in-house fleet; a Slider delivery replaces it).
export async function loadDeliveryAssignments(
  db: DatabaseService,
  ids: number[],
): Promise<Map<number, DeliveryAssignment>> {
  const out = new Map<number, DeliveryAssignment>();
  if (ids.length === 0) return out;
  const marks = ids.map(() => '?').join(', ');
  const [slider, runs] = await Promise.all([
    db.query<RowDataPacket[]>(
      `SELECT orderId, status, driverName, unknownStatus, failureReason, codCollectedAt, codAmount
         FROM externaldelivery WHERE provider = 'slider' AND orderId IN (${marks})`,
      ids,
    ),
    db.query<RowDataPacket[]>(
      `SELECT s.orderId, d.name, r.status AS runStatus
         FROM deliveryrunstop s
         JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId
         JOIN driver d ON d.id = r.driverId AND d.shopId = r.shopId
        WHERE s.orderId IN (${marks}) AND s.activeOrderId IS NOT NULL
          AND r.status IN ('draft', 'dispatched', 'in_progress')`,
      ids,
    ),
  ]);
  for (const r of runs) {
    const name = firstName(r.name as string);
    if (!name) continue;
    out.set(r.orderId as number, {
      kind: 'driver',
      driverFirstName: name,
      runStatus: r.runStatus as string,
    });
  }
  for (const r of slider) {
    out.set(r.orderId as number, {
      kind: 'slider',
      status: r.status as string,
      riderFirstName: firstName(r.driverName as string | null),
      unknownStatus: (r.unknownStatus as string | null) ?? null,
      failureReason: (r.failureReason as string | null) ?? null,
      codCollectedBySlider: r.codCollectedAt
        ? {
            amount:
              r.codAmount === null || r.codAmount === undefined
                ? null
                : String(Number(r.codAmount)),
            currency: 'AED',
          }
        : null,
    });
  }
  return out;
}
