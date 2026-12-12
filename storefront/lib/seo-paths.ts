// Path mapping for a shop's crawler files (pure, used by proxy.ts).
//
// On a shop host the public names are /robots.txt, /sitemap.xml and
// /sitemap-<name>.xml. Next cannot route "sitemap-<name>.xml" with a partly
// dynamic segment, so a child file is served from /sitemaps/<name>.xml. The
// shop slug is prefixed by proxy.ts exactly as for every other page.

const CHILD = /^\/sitemap-((?:pages|collections(?:-\d{1,5})?|products-\d{1,6}))\.xml$/;
const PATH_MODE_CHILD = /^\/([a-z0-9-]{1,63})\/sitemap-((?:pages|collections(?:-\d{1,5})?|products-\d{1,6}))\.xml$/;

// Also /favicon.ico and the Google Merchant Center feed: files of the shop's own (app/[shop]/favicon.ico), never an
// old-URL redirect candidate.
export function isSeoFilePath(pathname: string): boolean {
  return (
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml" ||
    pathname === "/favicon.ico" ||
    pathname === "/feeds/google-merchant.xml" ||
    CHILD.test(pathname)
  );
}

// Host mode: the path inside the shop's tree ("/sitemap-pages.xml" ->
// "/sitemaps/pages.xml"); anything else is returned unchanged.
export function shopTreePath(pathname: string): string {
  const m = CHILD.exec(pathname);
  return m ? `/sitemaps/${m[1]}.xml` : pathname;
}

// Local path mode (/<shop>/sitemap-<name>.xml): the internal route, or null.
export function pathModeSitemapPath(pathname: string): string | null {
  const m = PATH_MODE_CHILD.exec(pathname);
  return m ? `/${m[1]}/sitemaps/${m[2]}.xml` : null;
}
