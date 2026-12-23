import type { RowDataPacket } from 'mysql2/promise';
import { haversineDistanceKm, isUsablePin } from '../common/geo';
import type { Query } from './rider-settings';

export interface OrderPlace {
  id: number;
  outletId: number;
  regionId: number | null;
  area: string | null;
  dropoffLatitude: number | null;
  dropoffLongitude: number | null;
}

export interface Candidate {
  driverId: number;
  userId: number;
  name: string;
  isOnline: boolean;
  lastSeenAt: Date | null;
  activeOrders: number;
  coversArea: boolean;
}

const norm = (s: string) => s.trim().toLowerCase();
const inList = (ids: number[]) => `(${ids.map(() => '?').join(', ')})`;

// The active delivery zones of the order's branch that this address falls in:
// by region, by pin inside a placed circle, or (older shops) by area name.
async function zonesOf(query: Query, order: OrderPlace): Promise<Set<number>> {
  const zones = await query(
    `SELECT z.id, z.name, z.lat, z.lng, z.radiusKm, x.regionId
       FROM deliveryzone z LEFT JOIN deliveryzoneregion x ON x.zoneId = z.id AND x.regionId = ?
      WHERE z.outletId = ? AND z.isActive = 1`,
    [order.regionId ?? 0, order.outletId],
  );
  const lat = Number(order.dropoffLatitude);
  const lng = Number(order.dropoffLongitude);
  const pinned =
    order.dropoffLatitude !== null &&
    order.dropoffLongitude !== null &&
    isUsablePin(lat, lng);
  const out = new Set<number>();
  for (const z of zones) {
    const byPin =
      pinned &&
      z.lat !== null &&
      z.lng !== null &&
      z.radiusKm !== null &&
      haversineDistanceKm(lat, lng, Number(z.lat), Number(z.lng)) <=
        Number(z.radiusKm);
    const byName =
      !!order.area?.trim() && norm(z.name as string) === norm(order.area);
    if (z.regionId !== null || byPin || byName) out.add(z.id as number);
  }
  return out;
}

// Of `driver d`: online means the switch is on AND somebody is still signed in.
export const RIDER_ONLINE = `(d.isOnline = 1 AND EXISTS (SELECT 1 FROM refreshtoken t
              WHERE t.userId = d.userId AND t.revokedAt IS NULL AND t.expiresAt > NOW(3)))`;

// Every rider who could take this order: an active driver of this branch with a
// login that is on. Who is online, how busy they are and whether they cover the
// area comes with it; the caller decides what matters.
export async function loadCandidates(
  query: Query,
  shopId: number,
  order: OrderPlace,
): Promise<Candidate[]> {
  const rows = await query(
    `SELECT d.id, d.userId, d.name, d.lastSeenAt,
            ${RIDER_ONLINE} AS isOnline,
            (SELECT COUNT(*) FROM deliveryrunstop s JOIN deliveryrun r ON r.id = s.runId
              WHERE r.driverId = d.id AND s.shopId = d.shopId AND s.activeOrderId IS NOT NULL
                AND r.status IN ('draft', 'dispatched', 'in_progress')) AS activeOrders
       FROM driver d
       JOIN driveroutlet x ON x.driverId = d.id AND x.outletId = ?
       JOIN user u ON u.id = d.userId AND u.shopId = d.shopId AND u.disabledAt IS NULL AND u.invitePending = 0
      WHERE d.shopId = ? AND d.active = 1
      ORDER BY isOnline DESC, d.name, d.id`,
    [order.outletId, shopId],
  );
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id as number);
  const [regions, zones, orderZones] = await Promise.all([
    query(
      `SELECT driverId, regionId FROM driverregion WHERE driverId IN ${inList(ids)}`,
      ids,
    ),
    query(
      `SELECT driverId, zoneId FROM driverzone WHERE driverId IN ${inList(ids)}`,
      ids,
    ),
    zonesOf(query, order),
  ]);
  const of = (list: RowDataPacket[], id: number) =>
    list.filter((x) => x.driverId === id);
  return rows.map((r) => {
    const id = r.id as number;
    const myRegions = of(regions, id);
    const myZones = of(zones, id);
    return {
      driverId: id,
      userId: r.userId as number,
      name: r.name as string,
      isOnline: Number(r.isOnline) === 1,
      lastSeenAt: r.lastSeenAt as Date | null,
      activeOrders: Number(r.activeOrders),
      // No areas chosen = every area.
      coversArea:
        (!myRegions.length && !myZones.length) ||
        myRegions.some((x) => x.regionId === order.regionId) ||
        myZones.some((x) => orderZones.has(x.zoneId as number)),
    };
  });
}
