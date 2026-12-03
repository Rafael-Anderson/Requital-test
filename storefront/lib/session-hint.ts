// A per-shop "this browser has signed in here" hint, so the storefront does not
// probe GET /account/profile (a 401 plus a failed refresh, both logged as
// console errors) on every page view of a shopper who never signed in. The
// session itself stays in httpOnly cookies; this only decides whether to ask.
// Account and checkout pages always ask (shouldProbeSession), so a shopper who
// signed in before this hint existed, or cleared site data, is still found.
const KEY = (shopSlug: string) => `requital_storefront_signed_in:${shopSlug}`;

export function hasSessionHint(shopSlug: string): boolean {
  try {
    return window.localStorage.getItem(KEY(shopSlug)) === "1";
  } catch {
    return false;
  }
}

export function setSessionHint(shopSlug: string, signedIn: boolean): void {
  try {
    if (signedIn) window.localStorage.setItem(KEY(shopSlug), "1");
    else window.localStorage.removeItem(KEY(shopSlug));
  } catch {
    // Storage blocked (private mode): the always-probe pages still work.
  }
}

// Pages that need a definite answer whatever the hint says.
export function alwaysProbesSession(pathname: string): boolean {
  return /(^|\/)(account|checkout)(\/|$)/.test(pathname);
}

export function shouldProbeSession(shopSlug: string, pathname: string): boolean {
  return hasSessionHint(shopSlug) || alwaysProbesSession(pathname);
}
