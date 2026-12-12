import { resolveInternalApiOrigin } from "./api-origin";
import { internalAuthHeaders } from "./internal-auth";

// Server-only: relays a shop's Google Merchant Center feed, which the backend
// builds (backend/src/merchant-feed). Reached on the shop's own hosts as
// /feeds/google-merchant.xml (proxy.ts), and in local path mode at
// /<shop>/feeds/google-merchant.xml. The body is streamed through, never
// buffered, so a large catalogue does not sit in this server's memory.

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

export const MERCHANT_FEED_PATH = "/feeds/google-merchant.xml";

// Only a plain token shape is forwarded; anything else is dropped (the backend
// then answers 404 for a shop that requires one).
const TOKEN = /^[0-9a-f]{32}$/;

export function backendFeedPath(shopSlug: string, token: string | null): string {
  const base = `/public/${encodeURIComponent(shopSlug)}/feeds/google-merchant.xml`;
  return token && TOKEN.test(token) ? `${base}?token=${token}` : base;
}

function plain(status: number, body: string, extra: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...extra },
  });
}

export async function serveMerchantFeed(request: Request, shopSlug: string): Promise<Response> {
  const token = new URL(request.url).searchParams.get("token");
  const url = `${resolveInternalApiOrigin(process.env.INTERNAL_API_URL, API_URL)}${backendFeedPath(shopSlug, token)}`;
  const headers = new Headers(await internalAuthHeaders("GET", url));
  const inm = request.headers.get("if-none-match");
  if (inm) headers.set("If-None-Match", inm);
  let res: Response;
  try {
    res = await fetch(url, { headers, cache: "no-store" });
  } catch {
    return plain(503, "Service temporarily unavailable", { "Retry-After": "60" });
  }
  if (res.status === 404) return plain(404, "Not found");
  const out = new Headers({
    "Content-Type": "application/xml; charset=utf-8",
    "Cache-Control": res.headers.get("cache-control") ?? "public, max-age=900",
    "X-Robots-Tag": "noindex",
  });
  const etag = res.headers.get("etag");
  if (etag) out.set("ETag", etag);
  if (res.status === 304) return new Response(null, { status: 304, headers: out });
  if (!res.ok || !res.body) return plain(503, "Service temporarily unavailable", { "Retry-After": "60" });
  return new Response(res.body, { status: 200, headers: out });
}
