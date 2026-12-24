import { orderTag, type PushMessage } from '../push/push.service';

export interface OfferSummary {
  area: string | null;
  distanceKm: number | null;
}

const where = (o: OfferSummary) =>
  [
    o.area || 'New delivery',
    o.distanceKm === null ? null : `${o.distanceKm} km`,
  ]
    .filter(Boolean)
    .join(', ');

// What a locked phone shows. The area and the distance, never who or where
// exactly: that needs an accepted order and an open app.
export function offerMessage(
  orderId: number,
  offerId: number,
  o: OfferSummary,
  seconds: number,
): PushMessage {
  return {
    topic: 'offers',
    title: 'New delivery',
    body: `${where(o)}. Open to accept`,
    url: `/deliveries?offer=${offerId}`,
    tag: orderTag(orderId),
    ttlSeconds: Math.max(1, seconds),
  };
}

export function assignedMessage(
  orderId: number,
  stopId: number | null,
  o: OfferSummary,
): PushMessage {
  return {
    topic: 'deliveries',
    title: 'You have a new delivery',
    body: where(o),
    url: stopId ? `/deliveries/orders/${stopId}` : '/deliveries/orders',
    tag: orderTag(orderId),
    ttlSeconds: 3600,
  };
}

export function takenBackMessage(
  orderId: number,
  orderNumber: number,
): PushMessage {
  return {
    topic: 'deliveries',
    title: `Order #${orderNumber} was taken back`,
    body: 'The shop moved it. You do not need to deliver it',
    url: '/deliveries/orders',
    tag: orderTag(orderId),
    ttlSeconds: 3600,
    quiet: true,
  };
}
