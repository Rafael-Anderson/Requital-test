import { addOrderByCode } from "./api";

// The order this browser tab has just placed as a guest, so that registering or
// signing in right after it can add it to the account. Kept in this tab only, never
// in an address. The API still checks that it carries the account's phone number.
const KEY = (shopSlug: string) => `requital_recent_order:${shopSlug}`;

export function rememberRecentOrder(shopSlug: string, trackingToken: string): void {
  if (!/^[0-9A-F]{32}$/i.test(trackingToken)) return;
  try {
    window.sessionStorage.setItem(KEY(shopSlug), trackingToken);
  } catch {
    // Storage blocked: the order can still be added by hand.
  }
}

// Best effort: signing in never fails or waits on this.
export async function addRecentOrder(shopSlug: string): Promise<void> {
  try {
    const token = window.sessionStorage.getItem(KEY(shopSlug));
    if (!token) return;
    window.sessionStorage.removeItem(KEY(shopSlug));
    await addOrderByCode(shopSlug, token);
  } catch {
    // Not this account's order, or storage blocked.
  }
}
