import { isUdoraCancelledStatus, udoraStatusLabel } from './udora-order-mapper';

export type UdoraWritebackKind =
  | 'accept'
  | 'refuse'
  | 'courier_left'
  | 'pack'
  | 'finish'
  | 'photo_before'
  | 'photo_after';

export type GateDecision =
  | { action: 'send' }
  // Udora already has the order there (or past it): nothing to send, counts as synced.
  | { action: 'done'; reason: string }
  // Udora's status does not allow it: never sent, shown as "Not synced".
  | { action: 'fail'; reason: string };

const send: GateDecision = { action: 'send' };
const done = (reason: string): GateDecision => ({ action: 'done', reason });
const fail = (reason: string): GateDecision => ({ action: 'fail', reason });

// Theory review A6: a write-back is only SENT when the order's last known Udora
// status allows that transition (Udora: 1 New, 2 Accepted, 3 Completed, 4 Handed
// over, 5 Before-delivery photo, 7 Waiting at the shop, 10-12 postal; 6 and 9
// cancelled per the API FAQ). Unknown (null) is sent and Udora decides. The
// docs list no transition table, so this is the conservative reading of the
// status names: an order is accepted only while New, refused only while New or
// Accepted, handed over only once accepted, completed only once accepted.
export function writebackGate(
  kind: UdoraWritebackKind,
  status: number | null,
): GateDecision {
  const label = udoraStatusLabel(status);
  if (isUdoraCancelledStatus(status)) {
    return kind === 'refuse'
      ? done('already cancelled on Udora')
      : fail('The order is cancelled on Udora');
  }
  if (status === null) return send;
  switch (kind) {
    case 'accept':
      return status === 1 ? send : done(`already ${label} on Udora`);
    case 'refuse':
      return status === 1 || status === 2
        ? send
        : fail(
            `Udora has this order as "${label}": cancel it in your Udora account`,
          );
    case 'courier_left':
      if (status === 2 || status === 5) return send;
      if (status === 1) return fail('The order is not accepted on Udora yet');
      return done(`already ${label} on Udora`);
    case 'pack':
      if (status === 2) return send;
      if (status === 1) return fail('The order is not accepted on Udora yet');
      return done(`already ${label} on Udora`);
    case 'finish':
      if (status === 3) return done('already Completed on Udora');
      if (status === 1) return fail('The order is not accepted on Udora yet');
      return send;
    case 'photo_before':
    case 'photo_after':
      return send;
    default:
      return fail('unknown write-back');
  }
}

// The Udora status a successful write-back leaves the order in (what Udora's
// method names say it moves to), so the next gate decision is right before the
// next poll confirms it.
export function statusAfter(kind: UdoraWritebackKind): number | null {
  switch (kind) {
    case 'accept':
      return 2;
    case 'courier_left':
      return 4;
    case 'pack':
      return 10;
    case 'finish':
      return 3;
    default:
      return null;
  }
}
