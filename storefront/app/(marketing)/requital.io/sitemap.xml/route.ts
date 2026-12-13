// The requital.io sitemap: the landing page and nothing else. It never lists
// shops (CLAUDE.md, "Sitemaps and robots.txt, per host").
import { SITE_URL } from "@/landing/copy.en";

export const dynamic = "force-static";

export function GET() {
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${SITE_URL}/</loc></url>
</urlset>
`;
  return new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
