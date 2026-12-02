import type { ExternalDeliveryStatus } from '../../external-deliveries/constants';

// Slider's documented delivery statuses (partner API v1, "Status values" and
// "Webhook events", partners.slider-app.com/docs, last updated 2026-10-13), in
// the order a delivery goes through them. 'return_trip_started' means the
// delivery FAILED and the rider is bringing the item back; 'cancelled' ends it.
export const SLIDER_STATUSES = [
  'searching_rider',
  'rider_assigned',
  'heading_to_pickup',
  'at_pickup',
  'picked_up',
  'in_transit',
  'at_dropoff',
  'delivered',
  'return_trip_started',
  'cancelled',
] as const satisfies readonly ExternalDeliveryStatus[];
export type SliderStatus = (typeof SLIDER_STATUSES)[number];

const RANK: Record<SliderStatus, number> = {
  searching_rider: 0,
  rider_assigned: 1,
  heading_to_pickup: 2,
  at_pickup: 3,
  picked_up: 4,
  in_transit: 5,
  at_dropoff: 6,
  return_trip_started: 7,
  delivered: 8,
  cancelled: 8,
};

export const SLIDER_OPEN_STATUSES: readonly SliderStatus[] = [
  'searching_rider',
  'rider_assigned',
  'heading_to_pickup',
  'at_pickup',
  'picked_up',
  'in_transit',
  'at_dropoff',
];

// A documented Slider status, or null for anything else (a future status,
// a typo, a different casing). Unknown values are never guessed onto a known
// one: the caller parks them and shows them (they used to become 'pending').
export function mapSliderStatus(raw: unknown): SliderStatus | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  return (SLIDER_STATUSES as readonly string[]).includes(v)
    ? (v as SliderStatus)
    : null;
}

// A reported status as stored for display/evidence: lower-case letters, digits
// and underscores only, at most 64 characters (it is shown in the admin and
// written to sliderwebhookcall, never interpreted).
export function cleanReportedStatus(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const v = String(raw)
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return v || null;
}

export function isSliderOpen(status: string | null | undefined): boolean {
  return (SLIDER_OPEN_STATUSES as readonly string[]).includes(status ?? '');
}

export type SliderTransition =
  | { apply: true }
  | {
      apply: false;
      reason: 'same' | 'terminal' | 'stale' | 'after_return_trip';
    };

// Whether a reported status may replace the stored one. Forward only, because
// webhooks retry and arrive out of order and a poll can be older than a
// webhook; two exceptions:
//   - before pickup a rider can drop the job, so going back to
//     searching_rider / rider_assigned is allowed;
//   - after return_trip_started (a failed delivery) only 'cancelled' is
//     accepted: a later 'delivered' could mean "returned to the shop", and
//     must never mark the order delivered.
// 'delivered' and 'cancelled' are final. An unknown stored value (a manual
// carrier status, or 'pending' written by the old mapping) accepts anything.
export function sliderTransition(
  from: string | null | undefined,
  to: SliderStatus,
): SliderTransition {
  if (from === to) return { apply: false, reason: 'same' };
  const fromKnown = mapSliderStatus(from);
  if (!fromKnown) return { apply: true };
  if (fromKnown === 'delivered' || fromKnown === 'cancelled') {
    return { apply: false, reason: 'terminal' };
  }
  if (fromKnown === 'return_trip_started') {
    return to === 'cancelled'
      ? { apply: true }
      : { apply: false, reason: 'after_return_trip' };
  }
  if (RANK[to] > RANK[fromKnown]) return { apply: true };
  if (
    RANK[fromKnown] <= RANK.at_pickup &&
    (to === 'searching_rider' || to === 'rider_assigned')
  ) {
    return { apply: true };
  }
  return { apply: false, reason: 'stale' };
}

// Statuses at which the parcel has left the shop with the rider: the
// Requital order is moved to out for delivery (as staff would).
export const SLIDER_LEFT_SHOP: readonly SliderStatus[] = [
  'picked_up',
  'in_transit',
  'at_dropoff',
];

export const SLIDER_FAILED: readonly SliderStatus[] = [
  'return_trip_started',
  'cancelled',
];

export function sliderFailureReason(status: SliderStatus): string | null {
  if (status === 'return_trip_started') {
    return 'Slider: the rider could not deliver and is bringing the order back to the shop';
  }
  if (status === 'cancelled') return 'Slider cancelled the delivery';
  return null;
}
