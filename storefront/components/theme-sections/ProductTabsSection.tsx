"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { useShop } from "@/lib/shop-context";
import { listProducts } from "@/lib/api";
import { resolveProductTabs } from "@/lib/product-tabs";
import { themeTextPresetStyle } from "@/lib/theme-element-style";
import { PanelsTopLeft } from "lucide-react";
import PreviewEmpty from "./PreviewEmpty";
import ProductCard from "@/components/ProductCard";
import type { CardProduct } from "@/lib/types";
import type { SectionSettings, ThemeBlock } from "@/lib/theme-config-types";
import { useT } from "@/lib/i18n";

// Tailwind's JIT scanner needs literal class strings — no template
// interpolation.
const COLS_CLASS: Record<number, string> = {
  2: "grid-cols-2 sm:grid-cols-2",
  3: "grid-cols-2 sm:grid-cols-3",
  4: "grid-cols-2 sm:grid-cols-4",
  5: "grid-cols-2 sm:grid-cols-5",
  6: "grid-cols-2 sm:grid-cols-6",
};

const DEFAULT_PRODUCT_LIMIT = 8;

// Tabbed product carousel (theme-builder-expansion Phase 2). Pill toggles
// swap the product set client-side with no page load. Each tab's products
// are fetched lazily on its first activation and cached (in `byCollection`) for the
// life of the component. Reuses the shared <ProductCard> (already
// theme-driven, and carries the Phase 1 badge wiring) rather than
// ProductGridSection's own sub-block card system — this section is
// deliberately the lean cut (decision TBE2: collections only).
export default function ProductTabsSection({
  settings,
}: {
  sectionId: string;
  settings: SectionSettings;
  blocks: ThemeBlock[];
}) {
  const t = useT();
  const { shopSlug, outlets, previewToken } = useShop();
  const outletId = outlets[0]?.id;

  const tabs = resolveProductTabs(settings);
  const columns = COLS_CLASS[(settings.columns as number) ?? 4] ?? COLS_CLASS[4];
  const productLimit =
    typeof settings.productLimit === "number" && settings.productLimit > 0 ? settings.productLimit : DEFAULT_PRODUCT_LIMIT;
  const sectionTitle = typeof settings.sectionTitle === "string" ? settings.sectionTitle.trim() : "";

  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Keyed by collection, not by tab: a tab that is pointed at another collection must load again.
  const [byCollection, setByCollection] = useState<Record<string, CardProduct[]>>({});

  // The effective active tab, derived in render (not an effect) — a selection
  // that no longer matches any tab (merchant reordered/removed one in the
  // live preview) falls back to the first tab with no cascading re-render.
  const activeId = selectedId && tabs.some((t) => t.id === selectedId) ? selectedId : (tabs[0]?.id ?? "");

  const collectionId = tabs.find((t) => t.id === activeId)?.collectionId;

  useEffect(() => {
    if (collectionId === undefined || byCollection[collectionId] !== undefined) return;
    let cancelled = false;
    // In the builder the number can change without a new load, so it reads them all.
    listProducts(shopSlug, outletId, collectionId, undefined, previewToken, undefined, previewToken ? undefined : productLimit)
      .catch(() => [] as CardProduct[])
      .then((res) => {
        if (!cancelled) setByCollection((prev) => ({ ...prev, [collectionId]: res }));
      });
    return () => {
      cancelled = true;
    };
    // byCollection is deliberately not a dep: a resolved fetch must not re-trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionId, shopSlug, outletId, previewToken]);

  if (tabs.length === 0) {
    return <PreviewEmpty icon={PanelsTopLeft} title={"Choose the collections for your tabs"} hint={"Each tab shows the products of one collection."} />;
  }

  const products = collectionId === undefined ? undefined : byCollection[collectionId]?.slice(0, productLimit);
  const loading = products === undefined;

  return (
    <div className="theme-gutter-x theme-section-py mx-auto" style={{ maxWidth: "var(--theme-max-width, 80rem)" }}>
      {sectionTitle && (
        <h2 className="text-xl font-semibold theme-heading-gap" style={themeTextPresetStyle("h2")}>
          {sectionTitle}
        </h2>
      )}
      <div className="flex flex-wrap items-center gap-2 mb-6">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            data-preview-live
            onClick={() => setSelectedId(tab.id)}
            aria-pressed={tab.id === activeId}
            className={`px-4 py-1.5 max-md:py-3 rounded-full text-sm font-medium transition-colors ${
              tab.id === activeId
                ? "bg-accent text-accent-foreground"
                : "border border-stroke text-foreground hover:bg-mouse-over/10"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* §8.13.C item 3 — keyed on the active tab so it remounts on every
          switch and the one-shot .theme-tab-panel crossfade plays once (same
          mount-triggered pattern as .theme-newsletter-success). magic-line +
          height-animate are deferred until a template ships a real
          product_tabs section (blocked on hardcodable collectionIds). */}
      <div key={activeId} className="theme-tab-panel">
        {loading ? (
          <div className={`grid ${columns} theme-grid-gap`}>
            {Array.from({ length: Math.min(productLimit, 8) }).map((_, i) => (
              <div
                key={i}
                className="aspect-square theme-round-lg animate-pulse"
                style={{ background: "color-mix(in srgb, var(--foreground) 8%, transparent)" }}
              />
            ))}
          </div>
        ) : products.length === 0 ? (
          <p className="text-sm text-price-main">{t("No products in this collection yet.")}</p>
        ) : (
          <div className={`grid ${columns} theme-grid-gap`}>
            {products.map((product, i) => (
              <div key={product.id} className="theme-stagger-child" style={{ "--i": i } as CSSProperties}>
                <ProductCard product={product} orientation="grid" />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
