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
      // They took it from "Send to a rider" (not a run staff are still building).
      accepted: boolean;
    }
  | {
      // The marketplace's own rider collects the order at the shop.
      kind: 'marketplace';
      provider: string;
      // The marketplace's word for where the rider is; NULL = no rider yet.
      riderStatus: string | null;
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
  const [slider, runs, couriers] = await Promise.all([
    db.query<RowDataPacket[]>(
      `SELECT orderId, status, driverName, unknownStatus, failureReason, codCollectedAt, codAmount
         FROM externaldelivery WHERE provider = 'slider' AND orderId IN (${marks})`,
      ids,
    ),
    db.query<RowDataPacket[]>(
      `SELECT s.orderId, d.name, r.status AS runStatus,
              EXISTS (SELECT 1 FROM orderoffer f WHERE f.runId = r.id) AS accepted
         FROM deliveryrunstop s
         JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId
         JOIN driver d ON d.id = r.driverId AND d.shopId = r.shopId
        WHERE s.orderId IN (${marks}) AND s.activeOrderId IS NOT NULL
          AND r.status IN ('draft', 'dispatched', 'in_progress')`,
      ids,
    ),
    db.query<RowDataPacket[]>(
      `SELECT co.orderId, co.provider, d.riderStatus
         FROM channelorder co
         LEFT JOIN deliverooorder d
           ON d.connectionId = co.connectionId AND d.externalOrderId = co.externalOrderId
        WHERE co.orderId IN (${marks}) AND co.handover = 'marketplace_courier'`,
      ids,
    ),
  ]);
  for (const r of couriers) {
    out.set(r.orderId as number, {
      kind: 'marketplace',
      provider: r.provider as string,
      riderStatus: (r.riderStatus as string | null) ?? null,
    });
  }
  for (const r of runs) {
    const name = firstName(r.name as string);
    if (!name) continue;
    out.set(r.orderId as number, {
      kind: 'driver',
      driverFirstName: name,
      runStatus: r.runStatus as string,
      accepted: Number(r.accepted) === 1,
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
