import type { MetadataRoute } from "next";

// robots.txt for the admin host (admin.requital.io, and requital.io / www,
// which Caddy redirects here). Nothing here is for search engines, so crawlers
// are asked to stay out entirely. There is deliberately no /sitemap.xml on
// this host (404): it must never list shops (app/robots.test.ts pins both).
export const ADMIN_ROBOTS: MetadataRoute.Robots = {
  rules: { userAgent: "*", disallow: "/" },
};

export default function robots(): MetadataRoute.Robots {
  return ADMIN_ROBOTS;
}
