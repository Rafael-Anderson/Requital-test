import { resolveInternalApiOrigin } from "./api-origin";
import { internalAuthHeaders } from "./internal-auth";

// Server-only: serves a shop's sitemap files and robots.txt, which the backend
// builds (backend/src/sitemap). Reached on a shop's own hosts through proxy.ts
// (/sitemap.xml, /sitemap-<name>.xml, /robots.txt) and in local path mode at
// /<shop>/sitemap.xml etc. The backend decides visibility, the canonical host,
// splitting and caching; this only relays the bytes, the ETag and a 304.

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

// A child sitemap's public name ("pages", "collections", "collections-2",
// "products-3") as it appears in /sitemap-<name>.xml.
export const SITEMAP_CHILD_NAME = /^(?:pages|collections(?:-\d{1,5})?|products-\d{1,6})$/;

export type SeoFileKind = { kind: "sitemap"; file: string } | { kind: "robots" };

export function backendPathFor(shopSlug: string, what: SeoFileKind): string {
  const slug = encodeURIComponent(shopSlug);
  return what.kind === "robots"
    ? `/public/${slug}/robots`
    : `/public/${slug}/sitemap/${encodeURIComponent(what.file)}`;
}

function notFound(): Response {
  return new Response("Not found", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function serveSeoFile(request: Request, shopSlug: string, what: SeoFileKind): Promise<Response> {
  if (what.kind === "sitemap" && what.file !== "index" && !SITEMAP_CHILD_NAME.test(what.file)) return notFound();
  const url = `${resolveInternalApiOrigin(process.env.INTERNAL_API_URL, API_URL)}${backendPathFor(shopSlug, what)}`;
  const headers = new Headers(await internalAuthHeaders("GET", url));
  const inm = request.headers.get("if-none-match");
  if (inm) headers.set("If-None-Match", inm);
  let res: Response;
  try {
    res = await fetch(url, { headers, cache: "no-store" });
  } catch {
    return new Response("Service temporarily unavailable", {
      status: 503,
      headers: { "Retry-After": "60", "Cache-Control": "no-store" },
    });
  }
  if (res.status === 404) return notFound();
  const out = new Headers({
    "Content-Type": what.kind === "robots" ? "text/plain; charset=utf-8" : "application/xml; charset=utf-8",
    "Cache-Control": res.headers.get("cache-control") ?? "public, max-age=300",
  });
  const etag = res.headers.get("etag");
  if (etag) out.set("ETag", etag);
  if (what.kind === "sitemap") out.set("X-Robots-Tag", "noindex");
  if (res.status === 304) return new Response(null, { status: 304, headers: out });
  if (!res.ok) {
    return new Response("Service temporarily unavailable", {
      status: 503,
      headers: { "Retry-After": "60", "Cache-Control": "no-store" },
    });
  }
  return new Response(await res.text(), { status: 200, headers: out });
}
