// A link typed by the merchant ("/collections/roses", "#shop", "https://...", "mailto:..."),
// made to work on both shop addresses: a subdomain or own domain (base "") and /<slug>/ paths.
export function shopLink(url: unknown, shopBasePath: string): string | null {
  const link = typeof url === "string" ? url.trim() : "";
  if (!link) return null;
  if (/^(https?:|mailto:|tel:|#)/i.test(link)) return link;
  if (/^[a-z][a-z0-9+.-]*:/i.test(link) || link.startsWith("//")) return null; // javascript: and friends
  if (!link.startsWith("/")) return /^[^/\s]+\.[a-z]{2,}/i.test(link) ? `https://${link}` : `${shopBasePath}/${link}`;
  if (shopBasePath && link !== shopBasePath && !link.startsWith(`${shopBasePath}/`)) return `${shopBasePath}${link}`;
  return link;
}
