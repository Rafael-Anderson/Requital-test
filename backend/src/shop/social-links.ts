import { SOCIAL_PLATFORM_DOMAINS, SOCIAL_PLATFORMS } from './constants';

// Social links: shop.socialLinks (a JSON column, { platform: url }).
// Mirrored by hand in admin/lib/social-links.ts; change both together.

// Where a bare handle ("@requital.io") goes for each platform.
const HANDLE_URL: Record<string, (h: string) => string> = {
  instagram: (h) => `https://www.instagram.com/${h}`,
  facebook: (h) => `https://www.facebook.com/${h}`,
  tiktok: (h) => `https://www.tiktok.com/@${h}`,
  telegram: (h) => `https://t.me/${h}`,
  snapchat: (h) => `https://www.snapchat.com/add/${h}`,
  x: (h) => `https://x.com/${h}`,
  threads: (h) => `https://www.threads.net/@${h}`,
  youtube: (h) => `https://www.youtube.com/@${h}`,
  pinterest: (h) => `https://www.pinterest.com/${h}`,
};
const HANDLE = /^@?([A-Za-z0-9._-]{1,64})$/;
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u00AD]/g;

// What a merchant typed, turned into the URL we store: a handle ("@shop" or a
// bare "shop") becomes the platform's profile URL, and a URL without a scheme
// ("instagram.com/shop") gets https://. Blank is null (the link is removed).
export function normalizeSocialUrl(platform: string, raw: string): string | null {
  const v = String(raw ?? '').replace(INVISIBLE, '').trim();
  if (!v) return null;
  const toUrl = HANDLE_URL[platform];
  const handle = HANDLE.exec(v);
  // A bare word with no dot is a handle; "@x.y" is a handle too.
  if (toUrl && handle && (v.startsWith('@') || !v.includes('.'))) return toUrl(handle[1]);
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return v;
  return `https://${v.replace(/^\/+/, '')}`;
}

// Null when the URL is fine for the platform, else why not.
export function socialUrlProblem(platform: string, url: string): string | null {
  const domains = SOCIAL_PLATFORM_DOMAINS[platform];
  if (!domains) return `Unknown social platform '${platform}'`;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return `'${url}' is not a valid URL for ${platform}`;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return `${platform} link must be http(s)`;
  const host = parsed.hostname.toLowerCase();
  // The domain itself or a subdomain of it; a plain endsWith let "dropbox.com"
  // pass as an x.com link.
  if (!domains.some((d) => host === d || host.endsWith(`.${d}`))) {
    return `'${url}' doesn't look like a ${platform} link`;
  }
  return null;
}

// shop.socialLinks as stored, made safe to read. Rows written before the
// mysql2 migration (Prisma era) hold the map as a JSON-encoded STRING inside
// the JSON column, so it reads back as "{\"instagram\":...}" instead of an
// object; Object.keys() of that string is "0", "1", ... and the admin page
// then refused to save (a hidden "platform" named "0" failed validation).
// Unknown keys and empty values are dropped.
export function readSocialLinks(value: unknown): Record<string, string> {
  let v = value;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return {};
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const platform of SOCIAL_PLATFORMS) {
    const url = (v as Record<string, unknown>)[platform];
    if (typeof url === 'string' && url.trim()) out[platform] = url.trim();
  }
  return out;
}
