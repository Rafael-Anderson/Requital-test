// requital.io (and www.requital.io) is Requital's own marketing home, not a
// shop. proxy.ts asks this pure function first, before any backend lookup, so
// the landing page can never shadow a shop: it only answers for these two
// exact hosts, and every shop subdomain or custom domain gets `null` and takes
// the normal shop path unchanged.
//
// Until this page existed Caddy answered requital.io with a 301 to
// admin.requital.io for every path. That stays true for every path the landing
// page does not own, so an old link such as requital.io/login still lands on
// the admin.

export const PLATFORM_APEX = "requital.io";
export const PLATFORM_HOSTS = new Set([PLATFORM_APEX, `www.${PLATFORM_APEX}`]);
const ADMIN_ORIGIN = "https://admin.requital.io";
/** The generated home page (landing/document.tsx, written by landing/landing.generate.test.tsx). */
export const LANDING_HTML = "/landing-assets/index.html";
/** The folder that serves requital.io's robots.txt and sitemap.xml (app/(marketing)/requital.io). */
export const LANDING_SEGMENT = "/requital.io";

export type PlatformHomeDecision =
  | { kind: "rewrite"; to: string }
  | { kind: "redirect"; location: string }
  | { kind: "pass" };

export function isPlatformHost(hostname: string): boolean {
  return PLATFORM_HOSTS.has(hostname.toLowerCase());
}

export function platformHomeDecision(hostname: string, pathname: string, search: string): PlatformHomeDecision | null {
  const host = hostname.toLowerCase();
  if (!PLATFORM_HOSTS.has(host)) return null;
  // One host: www always moves to the bare domain, path and query kept.
  if (host !== PLATFORM_APEX) return { kind: "redirect", location: `https://${PLATFORM_APEX}${pathname}${search}` };

  if (pathname === "/") return { kind: "rewrite", to: LANDING_HTML };
  if (pathname === "/robots.txt") return { kind: "rewrite", to: `${LANDING_SEGMENT}/robots.txt` };
  if (pathname === "/sitemap.xml") return { kind: "rewrite", to: `${LANDING_SEGMENT}/sitemap.xml` };
  if (pathname === "/favicon.ico") return { kind: "rewrite", to: "/landing-assets/favicon.ico" };
  // The page's own static files and Next's assets are served as they are.
  if (pathname.startsWith("/landing-assets/") || pathname.startsWith("/_next/")) return { kind: "pass" };
  // The internal folder name is never a second address for the home page.
  if (pathname === LANDING_SEGMENT || pathname.startsWith(`${LANDING_SEGMENT}/`)) return { kind: "redirect", location: `https://${PLATFORM_APEX}/` };
  // Everything else keeps its old behaviour: the admin app.
  return { kind: "redirect", location: `${ADMIN_ORIGIN}${pathname}${search}` };
}
