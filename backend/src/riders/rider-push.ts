import { orderTag, type PushMessage } from '../push/push.service';

export interface OfferSummary {
  region: string | null;
  distanceKm: number | null;
}

const where = (o: OfferSummary) =>
  [
    o.region || 'New delivery',
    o.distanceKm === null ? null : `${o.distanceKm} km`,
  ]
    .filter(Boolean)
    .join(', ');

// What a locked phone shows: our own name of the region and the distance. Not the
// order's `area`, which the customer typed and can hold a whole address.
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
