import { STOREFRONT_URL, storefrontUrlFor } from "@/lib/api";
import type { Shop } from "@/lib/types";

const isLocalHost = (h: string) => h === "localhost" || h === "127.0.0.1" || h.endsWith(".local");

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/**
 * The address the preview loads. On a developer's machine the shop is a path (/my-shop); on a real
 * deploy it is the shop's own address without one, because storefront/proxy.ts adds the shop itself
 * and a path would be added twice. `path` is a page of the shop ("" = home). Null when the shop's
 * address cannot be worked out, so the builder says so instead of showing an empty frame.
 */
export function previewUrl(shop: Shop, themeId: number, path: string, token: string | null, arabic = false): string | null {
  const query = `?preview=true&themeId=${themeId}${token ? `&previewToken=${encodeURIComponent(token)}` : ""}`;
  const page = `${arabic ? "/ar" : ""}${path}`;
  const dev = hostOf(STOREFRONT_URL);
  if (dev && isLocalHost(dev)) return `${STOREFRONT_URL}/${shop.subdomain}${page}${query}`;
  const base = storefrontUrlFor(shop);
  const host = hostOf(base);
  return host && !isLocalHost(host) ? `${base}${page}${query}` : null;
}
