// The values `order.channel` takes for an order that arrived from a marketplace.
// Pure and dependency-free on purpose: orders/constants.ts, the notification
// service and the payments service all need to ask "is this a marketplace
// order?" and none of them should import the channels module to do it.
//
// 'stub_marketplace' is the deterministic test provider (never registered in
// production, see ChannelProviderRegistry).
export const MARKETPLACE_ORDER_CHANNELS = [
  'deliveroo',
  'talabat',
  'stub_marketplace',
] as const;

export function isMarketplaceChannel(
  channel: string | null | undefined,
): boolean {
  return (
    typeof channel === 'string' &&
    (MARKETPLACE_ORDER_CHANNELS as readonly string[]).includes(channel)
  );
}

// For INPUT validation: the same test, but forgiving about case and padding, so
// "Deliveroo " and "DELIVEROO" cannot be typed into a hand-made order either.
export function isMarketplaceChannelValue(
  channel: string | null | undefined,
): boolean {
  return (
    typeof channel === 'string' &&
    (MARKETPLACE_ORDER_CHANNELS as readonly string[]).includes(
      channel.trim().toLowerCase(),
    )
  );
}

// A connected Shopify store's orders. Not a marketplace: staff confirm, deliver
// and cancel them in the ordinary screens (Shopify is told afterwards), the
// buyer is the merchant's own customer (a customer row is matched or created).
// But like a marketplace order the money was taken elsewhere, the buyer heard
// from Shopify, and the amounts are Shopify's: see isImportedOrderChannel.
export const SHOPIFY_ORDER_CHANNEL = 'shopify';

// A connected Udora (Flowwow) seller account's orders. Like Shopify: worked in
// the ordinary order screens (Udora is told afterwards, only when the merchant
// turned write-back on), the buyer is matched or created as the merchant's own
// customer, the money was taken by Udora and the amounts are Udora's.
export const UDORA_ORDER_CHANNEL = 'udora';

// noon.com FBPI orders: imported like Udora (own module), handled in the
// ordinary order screens; amounts frozen as noon reported them.
export const NOON_ORDER_CHANNEL = 'noon';

// Providers whose orders live in the ordinary order screens rather than on the
// Marketplace desk. Every desk / marketplace-only query excludes them with
// OWN_SCREEN_PROVIDERS_SQL (a literal list, never user input).
export const OWN_SCREEN_PROVIDERS = [
  SHOPIFY_ORDER_CHANNEL,
  UDORA_ORDER_CHANNEL,
  NOON_ORDER_CHANNEL,
] as const;
export const OWN_SCREEN_PROVIDERS_SQL = "('shopify', 'udora', 'noon')";

// "This order was sold and paid somewhere else": a marketplace OR a connected
// Shopify store. Nothing customer facing is sent for it (no email, WhatsApp,
// survey), no payment link can be minted, no ad-platform conversion is sent and
// no loyalty points are earned, because the other platform already did each of
// those (or owns the relationship). Pure, like the helpers above.
export function isImportedOrderChannel(
  channel: string | null | undefined,
): boolean {
  return (
    isMarketplaceChannel(channel) ||
    channel === SHOPIFY_ORDER_CHANNEL ||
    channel === UDORA_ORDER_CHANNEL ||
    channel === NOON_ORDER_CHANNEL
  );
}

// Input validation for a hand-made order: a channel name only an integration
// may write (marketplaces and Shopify), forgiving about case and padding.
export function isReservedChannelValue(
  channel: string | null | undefined,
): boolean {
  return (
    isMarketplaceChannelValue(channel) ||
    (typeof channel === 'string' &&
      (OWN_SCREEN_PROVIDERS as readonly string[]).includes(
        channel.trim().toLowerCase(),
      ))
  );
}
