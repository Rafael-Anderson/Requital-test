import { getShop, getThemeConfig } from "./api";
import { resolveFaviconUrl } from "./seo";

// /favicon.ico on a shop host (proxy.ts rewrites it to app/[shop]/favicon.ico).
// Browsers ask for it on every first visit whatever the page's <link rel=icon>
// says, and with nothing there every shop host logged a 404. Answer: the shop's
// own icon (Theme settings favicon, shop favicon, then its logo: the same chain
// as the <head> link, resolveFaviconUrl) as a redirect, else a neutral default
// image. Never a 404, also when the shop data cannot be read.

// 32x32 PNG: a white shopping bag on a neutral grey rounded square.
export const DEFAULT_FAVICON_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAdElEQVR42u3XSwrAIAwE0JzRrfc/h13VjZrSdPLRZsCdMg8EMURMSqkNsehNUKUijHY5i7AqnyKsywfEvwFe5R3x5fAdc8AqJoCnqAK4IimCkHeuBpDmTABybwISkIA9Aee9hPknDAFwH0xCjGYhhlOP8fwC3oVkDSufU2IAAAAASUVORK5CYII=",
  "base64",
);

const ONE_DAY = "public, max-age=86400";

export async function faviconResponse(
  shopSlug: string,
  api: { getShop: typeof getShop; getThemeConfig: typeof getThemeConfig } = { getShop, getThemeConfig },
): Promise<Response> {
  let target: string | null = null;
  try {
    const [shop, theme] = await Promise.all([
      api.getShop(shopSlug),
      api.getThemeConfig(shopSlug, { preview: false }).catch(() => null),
    ]);
    target = resolveFaviconUrl(shop, theme);
  } catch {
    target = null;
  }
  // Only an absolute http(s) URL is followed; anything else gets the default.
  if (target && /^https?:\/\//i.test(target)) {
    return new Response(null, { status: 302, headers: { Location: target, "Cache-Control": "public, max-age=3600" } });
  }
  return new Response(new Uint8Array(DEFAULT_FAVICON_PNG), {
    status: 200,
    headers: { "Content-Type": "image/png", "Cache-Control": ONE_DAY, "X-Content-Type-Options": "nosniff" },
  });
}
