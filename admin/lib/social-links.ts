import { SOCIAL_PLATFORMS, type SocialPlatform } from "@/lib/types";

// Mirrors backend/src/shop/social-links.ts and SOCIAL_PLATFORM_DOMAINS in
// backend/src/shop/constants.ts by hand; change both together.

export const SOCIAL_DOMAINS: Record<SocialPlatform, string[]> = {
  instagram: ["instagram.com"],
  facebook: ["facebook.com", "fb.com"],
  tiktok: ["tiktok.com"],
  telegram: ["t.me", "telegram.me", "telegram.org"],
  snapchat: ["snapchat.com"],
  x: ["x.com", "twitter.com"],
  threads: ["threads.net", "threads.com"],
  youtube: ["youtube.com", "youtu.be"],
  pinterest: ["pinterest.com", "pin.it"],
};

const HANDLE_URL: Record<SocialPlatform, (h: string) => string> = {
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

// "@shop" or a bare "shop" becomes the profile URL; "instagram.com/shop" gets
// https://. Blank is null.
export function normalizeSocialUrl(platform: SocialPlatform, raw: string): string | null {
  const v = String(raw ?? "").replace(INVISIBLE, "").trim();
  if (!v) return null;
  const handle = HANDLE.exec(v);
  if (handle && (v.startsWith("@") || !v.includes("."))) return HANDLE_URL[platform](handle[1]);
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return v;
  return `https://${v.replace(/^\/+/, "")}`;
}

// The message shown under the field, or null when the link is fine.
export function socialUrlProblem(platform: SocialPlatform, url: string, label: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "Enter a link or an @handle";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "The link must start with https://";
  const host = parsed.hostname.toLowerCase();
  if (!SOCIAL_DOMAINS[platform].some((d) => host === d || host.endsWith(`.${d}`))) {
    return `This doesn't look like a link to ${label}`;
  }
  return null;
}

// shop.socialLinks as the API sends it, made safe: a legacy row could arrive
// as a JSON-encoded string, and unknown keys must never become "platforms".
export function readSocialLinks(value: unknown): Partial<Record<SocialPlatform, string>> {
  let v = value;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return {};
    }
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Partial<Record<SocialPlatform, string>> = {};
  for (const p of SOCIAL_PLATFORMS) {
    const url = (v as Record<string, unknown>)[p];
    if (typeof url === "string" && url.trim()) out[p] = url.trim();
  }
  return out;
}
