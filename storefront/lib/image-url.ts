import { isLocalHost } from "./is-local-host";

// Responsive, re-encoded images for merchant uploads, through Next's image
// optimiser (/_next/image): the right width for the screen and WebP instead of
// the original file (a live shop's home page loaded 41 MB of 2 MB PNGs).
//
// Only our own uploads on the PUBLIC API origin are routed through it: the
// optimiser refuses local addresses (dangerouslyAllowLocalIP is off), so in
// development, CI and e2e (API on localhost) the original URL is used exactly
// as before. Anything else (an external URL, an SVG, a GIF) is left alone.
// next.config.ts allows exactly this origin and path, and IMAGE_WIDTHS must
// equal its imageSizes + deviceSizes (a width outside them is a 400).

const API_ORIGIN = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000").replace(/\/+$/, "");

export const IMAGE_SIZES = [64, 128, 256, 384] as const;
export const DEVICE_SIZES = [640, 828, 1080, 1200, 1920] as const;
export const IMAGE_WIDTHS: readonly number[] = [...IMAGE_SIZES, ...DEVICE_SIZES];
export const IMAGE_QUALITY = 75;

function apiOriginIsPublic(origin: string): boolean {
  try {
    return !isLocalHost(new URL(origin).hostname);
  } catch {
    return false;
  }
}

const OPTIMIZE = apiOriginIsPublic(API_ORIGIN);

export function isOptimizableImage(url: string | null | undefined, origin = API_ORIGIN, enabled = OPTIMIZE): boolean {
  if (!enabled || !url) return false;
  if (!url.startsWith(`${origin}/uploads/`)) return false;
  const path = url.split(/[?#]/)[0].toLowerCase();
  return /\.(jpe?g|png|webp)$/.test(path);
}

export function optimizedImageUrl(url: string, width: number): string {
  return `/_next/image?url=${encodeURIComponent(url)}&w=${width}&q=${IMAGE_QUALITY}`;
}

// srcset candidates up to twice the largest width the image is ever drawn at
// (sharp on 2x screens, nothing larger), and a src for browsers without srcset.
export function responsiveImageAttrs(url: string, maxDisplayWidth: number): { src: string; srcSet: string } {
  const cap = Math.min(maxDisplayWidth * 2, DEVICE_SIZES[DEVICE_SIZES.length - 1]);
  const widths = IMAGE_WIDTHS.filter((w) => w <= cap);
  const next = IMAGE_WIDTHS.find((w) => w >= cap);
  if (next && !widths.includes(next)) widths.push(next);
  const fallbackWidth = widths.find((w) => w >= Math.min(maxDisplayWidth, 828)) ?? widths[widths.length - 1];
  return {
    src: optimizedImageUrl(url, fallbackWidth),
    srcSet: widths.map((w) => `${optimizedImageUrl(url, w)} ${w}w`).join(", "),
  };
}
