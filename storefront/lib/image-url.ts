// Smaller copies of merchant photos: the right width for the screen, as WebP, instead
// of the original file (a live shop's home page loaded 41 MB of 2 MB PNGs).
//
// The API keeps them ready next to the originals (backend/src/storage/photo-sizes.ts:
// made when a photo is uploaded, and in the background for older ones), so nobody
// waits for a photo to be shrunk and a deploy does not throw them away. They are read
// through our own address, /_photos/... (next.config.ts rewrites, proxy.ts matcher), so
// they come over the connection the page already has open.
//
// Only our own uploads: an external URL, an SVG or a GIF is left alone. IMAGE_WIDTHS
// must equal PHOTO_WIDTHS there (any other width is a 404, and the original is shown).

const API_ORIGIN = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000").replace(/\/+$/, "");

export const IMAGE_SIZES = [64, 128, 256, 384] as const;
export const DEVICE_SIZES = [640, 828, 1080, 1200, 1920] as const;
export const IMAGE_WIDTHS: readonly number[] = [...IMAGE_SIZES, ...DEVICE_SIZES];

export function isOptimizableImage(url: string | null | undefined, origin = API_ORIGIN): url is string {
  if (!url) return false;
  if (!url.startsWith(`${origin}/uploads/`)) return false;
  const path = url.split(/[?#]/)[0].toLowerCase();
  return /\.(jpe?g|png|webp)$/.test(path);
}

export function optimizedImageUrl(url: string, width: number): string {
  const key = url.split(/[?#]/)[0].split("/uploads/").slice(1).join("/uploads/");
  return `/_photos/${key}.w${width}.webp`;
}

// A photo behind a whole section or page (CSS has no srcset): the widest copy.
export function backgroundImageUrl(url: string): string {
  return isOptimizableImage(url) ? optimizedImageUrl(url, 1920) : url;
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
