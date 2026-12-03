import { createContext } from "react";
import type { ThemeSection } from "./theme-config-types";

// Exactly one <h1> per page. On a themed home page the first visible Hero
// section with a non-empty visible heading block owns it; any later Hero
// heading is an <h2> (headings follow structure, never size: the style stays
// the same). When no section has one, the page renders a visually hidden <h1>
// with the shop's name instead (app/[shop]/page.tsx).
export function pageHeadingSectionId(sections: ThemeSection[]): string | null {
  const visible = [...sections].filter((s) => s.visible).sort((a, b) => a.order - b.order);
  for (const s of visible) {
    if (s.type !== "hero") continue;
    const hasHeading = s.blocks.some(
      (b) => b.visible && b.type === "heading" && typeof b.settings.text === "string" && b.settings.text.trim() !== "",
    );
    if (hasHeading) return s.id;
  }
  return null;
}

// The id of the section that renders the page <h1>; null = none of them.
export const PageHeadingContext = createContext<string | null>(null);
