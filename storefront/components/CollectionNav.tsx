"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { useShop } from "@/lib/shop-context";
import { listCollections } from "@/lib/api";
import { resolveNavLinkStyle } from "@/lib/nav-menu-style";
import { useMenuRowOverflow } from "@/lib/use-menu-row-overflow";
import type { Collection } from "@/lib/types";
import { useT } from "@/lib/i18n";

// Below md the row never scrolls sideways, the same way MenuBar's does: it shows the
// collections that fit on one line and a chevron that opens the rest underneath. The
// chevron takes the "Collection Slider Arrow Color" / "Active Color" Appearance Color
// fields ("mobile view" in their own labels). From md up the row scrolls natively.
const TOGGLE_CLASS =
  "md:hidden shrink-0 flex items-center justify-center size-11 rounded-full text-[var(--color-collection-arrow)] hover:text-[var(--color-collection-arrow-active)] transition-colors cursor-pointer";

// A themed shop's chevron follows the header text colour instead of the legacy teal Appearance Color default,
// which on the starter templates is a Requital accent no template uses.
const TOGGLE_CLASS_THEMED =
  "md:hidden shrink-0 flex items-center justify-center size-11 rounded-full opacity-70 hover:opacity-100 transition-opacity cursor-pointer";

// `inline`: rendered inside a header row (MenuBar passes it through when it has no configured menu items to
// show) instead of as the full-width bar under the header. An inline copy keeps no border or page-width wrapper
// and may shrink to its cell (min-w-0); without that a bar built for the full width overflowed its grid cell on
// top of the logo and icons (Heritage at 360px).
export default function CollectionNav({ inline = false }: { inline?: boolean } = {}) {
  const t = useT();
  const { shopSlug, shopBasePath, previewToken, themeConfig, initialTopCollections } = useShop();
  // The nav_menu block's link treatment applies to this auto-generated list too (it used to ignore it, so
  // an Atelier or Heritage shop with no configured menu got today's default grey pills in any header colour).
  const navBlock = themeConfig?.header.blocks.find((b) => b.type === "nav_menu");
  const navLinkStyle = resolveNavLinkStyle(navBlock?.settings.style as string | undefined);
  const defaultStyle = navBlock?.settings.style === undefined || navBlock.settings.style === "pill";
  const pathname = usePathname();
  const relativePathname = shopBasePath ? pathname.slice(shopBasePath.length) : pathname;
  const activeSlug = relativePathname.startsWith("/collections/")
    ? relativePathname.slice("/collections/".length)
    : null;
  const [collections, setCollections] = useState<Collection[]>(initialTopCollections ?? []);
  const measureRef = useRef<HTMLDivElement>(null);
  const rowId = useId();
  const [expanded, setExpanded] = useState(false);
  const { fitCount, overflowing } = useMenuRowOverflow(measureRef, collections);
  // Closed again on the next page: the header stays mounted across a navigation.
  const [openedOn, setOpenedOn] = useState(pathname);
  if (openedOn !== pathname) {
    setOpenedOn(pathname);
    setExpanded(false);
  }

  const seeded = initialTopCollections !== undefined && !previewToken;
  useEffect(() => {
    if (seeded) return;
    listCollections(shopSlug, previewToken)
      .then((all) => setCollections(all.filter((c) => c.parentCollectionId === null)))
      .catch(() => setCollections([]));
  }, [shopSlug, previewToken, seeded]);

  if (collections.length === 0) return null;

  // The collection being looked at leads the row on a phone, so it is never one of the hidden ones.
  const activeIndex = collections.findIndex((c) => c.slug === activeSlug);
  const onFirstLine = fitCount === null || activeIndex < fitCount;
  const showCount = fitCount === null || !overflowing ? collections.length : Math.max(1, fitCount);
  const linkClass = (active: boolean) =>
    defaultStyle
      ? `px-3 py-1.5 rounded-full whitespace-nowrap transition-colors ${active ? "bg-accent text-accent-foreground" : "text-zinc-600 hover:bg-mouse-over/10"}`
      : `whitespace-nowrap ${navLinkStyle.className} ${active ? "opacity-100! font-semibold" : ""}`;
  const Wrapper = inline ? "div" : "nav";
  return (
    <Wrapper className={inline ? "min-w-0" : "border-t border-stroke"} style={navLinkStyle.useHeadingFont ? { fontFamily: "var(--theme-heading-font, inherit)" } : undefined}>
      <div className={inline ? "flex items-center gap-1 min-w-0" : "mx-auto max-w-7xl px-2 sm:px-4 flex items-center gap-1"}>
        <div className="min-w-0 max-md:flex-1">
          <div
            id={rowId}
            className={`flex items-center gap-1 py-2 max-md:py-1 text-sm min-w-0 md:overflow-x-auto ${expanded ? "max-md:flex-wrap" : "max-md:overflow-hidden"}`}
          >
            {collections.map((c, i) => {
              const hidden = !expanded && (onFirstLine ? i >= showCount : i !== activeIndex && i >= showCount - 1);
              return (
                <Link
                  key={c.id}
                  href={`${shopBasePath}/collections/${c.slug}`}
                  aria-current={activeSlug === c.slug ? "page" : undefined}
                  className={`${linkClass(activeSlug === c.slug)} tap max-md:my-1.5 max-md:min-w-0 ${hidden ? "max-md:hidden" : ""} ${!onFirstLine && i === activeIndex ? "max-md:-order-1" : ""}`}
                >
                  {/* A name too long for the row on its own ends in dots instead of a cut. */}
                  <span className="max-md:block max-md:truncate">{c.name}</span>
                </Link>
              );
            })}
          </div>
          {/* The measuring copy (see useMenuRowOverflow): zero height, invisible, same width. */}
          <div ref={measureRef} aria-hidden="true" inert className="flex flex-wrap items-center gap-1 text-sm h-0 overflow-hidden invisible pointer-events-none md:hidden">
            {collections.map((c) => (
              <span key={c.id} className={linkClass(activeSlug === c.slug)}>
                {c.name}
              </span>
            ))}
          </div>
        </div>
        {overflowing && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={rowId}
            aria-label={expanded ? t("Show fewer collections") : t("Show all collections")}
            onClick={() => setExpanded((v) => !v)}
            className={`${themeConfig ? TOGGLE_CLASS_THEMED : TOGGLE_CLASS} self-start mt-1`}
          >
            <ChevronDown className={`size-4 transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
        )}
      </div>
    </Wrapper>
  );
}
