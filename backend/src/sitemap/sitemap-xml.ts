// Pure sitemap XML (sitemaps.org 0.9): escaping, urlset and index documents,
// and splitting a URL list into files under the protocol's limits.

export const SITEMAP_NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';
export const IMAGE_NS = 'http://www.google.com/schemas/sitemap-image/1.1';

// Protocol limits: 50,000 URLs and 50 MB (uncompressed) per file.
export const MAX_URLS_PER_FILE = 50_000;
export const MAX_BYTES_PER_FILE = 50 * 1024 * 1024;

export interface SitemapEntry {
  loc: string;
  // W3C datetime. Omitted when the record has no real modification time.
  lastmod?: string;
  // Absolute URL of the main image, when one is known.
  image?: string;
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// One path segment of a storefront URL (a slug or an id), percent-encoded.
export function pathSegment(value: string | number): string {
  return encodeURIComponent(String(value));
}

export function urlEntryXml(e: SitemapEntry): string {
  let xml = `<url><loc>${escapeXml(e.loc)}</loc>`;
  if (e.lastmod) xml += `<lastmod>${escapeXml(e.lastmod)}</lastmod>`;
  if (e.image)
    xml += `<image:image><image:loc>${escapeXml(e.image)}</image:loc></image:image>`;
  return `${xml}</url>`;
}

const URLSET_OPEN = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="${SITEMAP_NS}" xmlns:image="${IMAGE_NS}">\n`;
const URLSET_CLOSE = `</urlset>\n`;

export function urlsetXml(entries: SitemapEntry[]): string {
  return (
    URLSET_OPEN +
    entries.map((e) => `${urlEntryXml(e)}\n`).join('') +
    URLSET_CLOSE
  );
}

export function indexXml(locs: string[]): string {
  const body = locs
    .map((loc) => `<sitemap><loc>${escapeXml(loc)}</loc></sitemap>\n`)
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="${SITEMAP_NS}">\n${body}</sitemapindex>\n`;
}

// Splits entries into files of at most `maxUrls` URLs and `maxBytes` bytes
// (UTF-8, including the document wrapper). Order is kept. An empty list gives
// no files. A single entry larger than maxBytes still gets its own file (it
// cannot be split), which only matters for absurdly small test limits.
export function splitEntries(
  entries: SitemapEntry[],
  maxUrls = MAX_URLS_PER_FILE,
  maxBytes = MAX_BYTES_PER_FILE,
): SitemapEntry[][] {
  const overhead = Buffer.byteLength(URLSET_OPEN + URLSET_CLOSE);
  const files: SitemapEntry[][] = [];
  let current: SitemapEntry[] = [];
  let bytes = overhead;
  for (const e of entries) {
    const size = Buffer.byteLength(urlEntryXml(e)) + 1;
    if (
      current.length > 0 &&
      (current.length >= maxUrls || bytes + size > maxBytes)
    ) {
      files.push(current);
      current = [];
      bytes = overhead;
    }
    current.push(e);
    bytes += size;
  }
  if (current.length > 0) files.push(current);
  return files;
}
