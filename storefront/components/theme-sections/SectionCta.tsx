"use client";

import { ArrowRight } from "lucide-react";
import { useShop } from "@/lib/shop-context";
import { editableAttrs } from "@/lib/editable-attrs";
import { shopLink } from "@/lib/shop-link";
import {
  resolveButtonElementStyle,
  resolveButtonFillStyle,
  resolveButtonHoverClass,
  themeButtonBaseStyle,
} from "@/lib/theme-element-style";
import type { ThemeBlock } from "@/lib/theme-config-types";

// The main button of a section (a `cta` block). Without a link it goes to the products on the
// homepage (#shop).
export default function SectionCta({ block, sectionId, className = "mt-6" }: { block: ThemeBlock; sectionId: string; className?: string }) {
  const { shop, shopBasePath, previewMode, themeConfig } = useShop();
  const label = typeof block.settings.label === "string" ? block.settings.label : "";
  if (!label) return null;
  const primary = themeConfig?.globalSettings.buttons.primary;
  const hover = resolveButtonHoverClass(primary?.hoverEffect, primary?.pressEffect);
  return (
    <a
      {...editableAttrs(previewMode, { id: block.id, sectionId, type: "cta_button", reorderable: true })}
      href={shopLink(block.settings.linkUrl, shopBasePath) ?? "#shop"}
      className={`${className} inline-block px-6 py-3 text-sm font-medium text-accent-foreground bg-accent ${hover.className}`}
      style={{ ...themeButtonBaseStyle(), ...resolveButtonFillStyle(shop?.buttonFill), ...resolveButtonElementStyle(block.settings) }}
    >
      {label}
      {hover.showIcon && <ArrowRight className="theme-btn-icon turns inline-block ms-1.5 size-4 align-[-3px]" aria-hidden="true" />}
    </a>
  );
}
