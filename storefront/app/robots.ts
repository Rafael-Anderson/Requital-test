import type { MetadataRoute } from "next";

// robots.txt for a request that reaches the storefront on no shop's host
// (local development, or a bare address). A shop host never gets this file:
// proxy.ts rewrites /robots.txt there to that shop's own one
// (app/[shop]/robots.txt). There is no platform-wide sitemap: a crawler must
// never be handed a list of shops, so nothing here is indexable.
export const PLATFORM_ROBOTS: MetadataRoute.Robots = {
  rules: { userAgent: "*", disallow: "/" },
};

export default function robots(): MetadataRoute.Robots {
  return PLATFORM_ROBOTS;
}
