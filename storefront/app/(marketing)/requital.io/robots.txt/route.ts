// robots.txt for requital.io only (proxy.ts rewrites the bare host's
// /robots.txt here). Shop hosts keep their own files; the no-shop fallback
// (app/robots.ts) still disallows everything.
import { SITE_URL } from "@/landing/copy.en";

export const dynamic = "force-static";

export function GET() {
  const body = ["User-agent: *", "Allow: /", "", `Sitemap: ${SITE_URL}/sitemap.xml`, ""].join("\n");
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
