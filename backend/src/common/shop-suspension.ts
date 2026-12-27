// Why a shop is offline (shop.suspensionReason): 'platform' = Requital staff took it
// offline; 'billing' = its plan is not paid; 'cancelled' = its plan has ended.
export const isBillingSuspension = (reason: string | null | undefined) =>
  reason === 'billing' || reason === 'cancelled';

export const BILLING_OFFLINE_MESSAGE =
  'This store is offline because its Requital plan is not active. Ask the owner of the shop.';

// May this person still sign in? Admins of a shop whose plan lapsed can, to pay or to
// download their data (AuthGuard keeps them to those pages).
export const maySignIn = (
  role: string,
  shop:
    { suspendedAt: Date | null; suspensionReason?: string | null } | undefined,
) =>
  !shop?.suspendedAt ||
  (role === 'admin' && isBillingSuspension(shop.suspensionReason));
