// The accessible name of the header cart icon (a link to /cart, or a button
// that opens the cart drawer). The visible count badge is aria-hidden, so the
// number is spoken once, as part of this name.
export function cartIconLabel(count: number, opensDrawer: boolean): string {
  const base = opensDrawer ? "Open cart" : "Cart";
  if (count <= 0) return base;
  return `${base}, ${count} ${count === 1 ? "item" : "items"}`;
}
