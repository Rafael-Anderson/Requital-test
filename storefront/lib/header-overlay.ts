import type { ThemeConfig } from "./theme-config-types";
import { visibleSections } from "./home-section-queries";

export interface HeaderOverlay {
  // The header lies on top of the hero instead of above it.
  active: boolean;
  // White logo and links while it does (the photo is darkened for white text).
  light: boolean;
}

const NONE: HeaderOverlay = { active: false, light: false };

// "See-through over the photo". Only on the homepage, only when an edge-to-edge hero is the very
// first thing on it: anywhere else there is no photo to lie on.
export function headerOverlay(config: ThemeConfig | null, isHome: boolean): HeaderOverlay {
  const h = config?.header.settings;
  if (!config || !isHome || !h?.overlayHero || !h.transparentOnHero || h.scrollBehavior !== "reveal-on-hero") return NONE;
  const first = visibleSections(config.sections)[0];
  if (first?.type !== "hero" || first.settings.heroLayout === "inset" || first.settings.visibility === "desktop" || first.settings.visibility === "mobile") {
    return NONE;
  }
  const photos = first.settings.bannerImages;
  const hasPhoto = Array.isArray(photos) && photos.some((p) => !!(p as { url?: string } | null)?.url);
  return { active: true, light: hasPhoto && first.settings.textTone === "light" };
}
