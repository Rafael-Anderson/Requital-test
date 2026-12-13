import { copy } from "./copy.en";

// A real screenshot of the admin theme builder editing a demo shop (seeded
// locally with invented products, see docs/landing/DESIGN.md "Imagery plan").
// Pre-encoded AVIF and WebP at 1x and 2x, so the page needs no image optimiser
// round trip; width and height reserve the box (no layout shift); lazy because
// it is below the first screen.
export function StoreShot() {
  return (
    <div className="lp-browser frame" data-visual>
      <div className="lp-browser-bar" data-ui aria-hidden="true">
        <span className="lp-browser-url">admin.requital.io/theme</span>
      </div>
      <picture>
        <source
          type="image/avif"
          srcSet="/landing-assets/theme-builder-1x.avif 1440w, /landing-assets/theme-builder-2x.avif 2880w"
          sizes="(min-width: 1440px) 1280px, calc(100vw - 48px)"
        />
        <source
          type="image/webp"
          srcSet="/landing-assets/theme-builder-1x.webp 1440w, /landing-assets/theme-builder-2x.webp 2880w"
          sizes="(min-width: 1440px) 1280px, calc(100vw - 48px)"
        />
        <img
          src="/landing-assets/theme-builder-1x.webp"
          width={1440}
          height={520}
          alt={copy.store.shotAlt}
          loading="lazy"
          decoding="async"
        />
      </picture>
    </div>
  );
}
