import { inEnglish, tn, type Say } from "./i18n/text";

// The accessible name of the header cart icon (a link to /cart, or a button
// that opens the cart drawer). The visible count badge is aria-hidden, so the
// number is spoken once, as part of this name.
export function cartIconLabel(count: number, opensDrawer: boolean, t: Say = inEnglish): string {
  const base = opensDrawer ? t("Open cart") : t("Cart");
  if (count <= 0) return base;
  return `${base}, ${tn(count, "1 item", "{n} items", t)}`;
}
