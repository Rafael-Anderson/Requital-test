import type { Metadata } from "next";

// Pages that are personal, transactional or token-bearing: robots.txt already
// disallows them (backend sitemap/robots-txt.ts ROBOTS_DISALLOW), and this keeps
// them out of an index a crawler reached by another route. The canonical is
// cleared because the shop layout's canonical is the home page, and a noindex
// page claiming to be the home page sends crawlers a contradiction.
export const NOINDEX_METADATA: Metadata = {
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};
