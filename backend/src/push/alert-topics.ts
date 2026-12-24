// What a person can choose to hear on their phone. Mirrored by hand in
// admin/lib/alerts.ts.
export const ALERT_TOPICS = [
  // Marketplace orders: the marketplace gives the shop a few minutes to accept.
  'marketplace',
  // Orders from the shop itself: website, Shopify, taken by hand.
  'orders',
  // For who delivers: an order on offer, and an order given or taken back.
  'offers',
  'deliveries',
] as const;
export type AlertTopic = (typeof ALERT_TOPICS)[number];

export const parseOff = (value: string | null): AlertTopic[] => {
  const off = (value ?? '').split(',');
  return ALERT_TOPICS.filter((t) => off.includes(t));
};
