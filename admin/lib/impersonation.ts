import { getShopNames, impersonateShop } from "./platform-api";
import { confirmDialog } from "./dialogs";

// Tracks "the merchant session currently in this tab is an impersonation of
// shop X" across the moment the session dies out from under RequireAuth
// (token expiry) — by the time that fires, AuthProvider's `user` is already
// null, so there's nothing left on `user.impersonating`/`user.shopId` to
// read. Set whenever a live session reports impersonating=true (see
// auth-context.tsx), read by RequireAuth to route an expired impersonation
// session to /impersonation-ended instead of /login, cleared once consumed
// or once a real (non-impersonating) session is active.
export const IMPERSONATION_SHOP_KEY = "requital_admin_impersonating_shop_id";

export function rememberImpersonatingShop(shopId: number) {
  localStorage.setItem(IMPERSONATION_SHOP_KEY, String(shopId));
}

export function forgetImpersonatingShop() {
  localStorage.removeItem(IMPERSONATION_SHOP_KEY);
}

export function getRememberedImpersonatingShopId(): string | null {
  return localStorage.getItem(IMPERSONATION_SHOP_KEY);
}

// "Rosie (rosie.com)": two shops can have the same name.
async function shopInWords(shopId: number): Promise<string> {
  const [shop] = await getShopNames({ ids: [shopId] }).catch(() => []);
  return shop ? `${shop.name} (${shop.address})` : `shop ${shopId}`;
}

// Shared by the shops list and shop detail page so the confirm copy and the
// synchronous-navigation requirement live in exactly one place. Deliberately
// same-tab (not window.open) — window.open after an `await` is silently
// popup-blocked by most browsers (only a *synchronous* click-handler call
// is exempt), which was the actual bug behind "impersonation does nothing."
//
// Session-cookie migration (security audit finding #1), phase 2 — the
// impersonate call is same-origin (this admin app's own API host,
// regardless of which frontend page triggered it) and already sent with
// credentials: "include" (see platform-api.ts's platformFetch), so the
// staff session cookies it sets land in the browser automatically the
// moment this response arrives — no separate token handoff into local
// storage needed anymore.
export async function startImpersonation(shopId: number, screen = "/"): Promise<boolean> {
  const which = await shopInWords(shopId);
  const confirmed = await confirmDialog({
    message:
      `Log in as the admin of ${which}?\n\n` +
      "This opens the merchant admin as this shop's owner. Your session is logged and expires in 1 hour.",
    confirmLabel: "Log in as shop",
  });
  if (!confirmed) return false;
  await impersonateShop(shopId);
  rememberImpersonatingShop(shopId);
  window.location.href = screen;
  return true;
}

export async function confirmSuspend(shopId: number): Promise<boolean> {
  const which = await shopInWords(shopId);
  return confirmDialog({
    message:
      `Suspend ${which}?\n\n` +
      "This blocks merchant login and takes the storefront offline. It's reversible, you can unsuspend at any time.",
    confirmLabel: "Suspend shop",
    destructive: true,
  });
}
