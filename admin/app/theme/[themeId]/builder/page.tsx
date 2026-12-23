"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useThemeEditor } from "@/lib/useThemeEditor";
import { getShop } from "@/lib/api";
import type { Shop } from "@/lib/types";
import PageLoader from "@/components/ui/PageLoader";
import BuilderTopBar from "@/components/theme-builder/BuilderTopBar";
import BuilderPanel from "@/components/theme-builder/BuilderPanel";
import PreviewFrame, { PreviewPageSelector } from "@/components/theme-builder/PreviewFrame";
import { Eye, LayoutList, Palette, SlidersHorizontal } from "lucide-react";

// The panel is a fixed column from 1024px up and a slide-over drawer below it.
const WIDE_QUERY = "(min-width: 1024px)";

// On a phone the panel takes the whole screen and this bar switches between it and the preview.
const PHONE_VIEWS = [
  { key: "preview", label: "Preview", Icon: Eye },
  { key: "sections", label: "Sections", Icon: LayoutList },
  { key: "design", label: "Design", Icon: Palette },
  { key: "settings", label: "Settings", Icon: SlidersHorizontal },
] as const;

// Full-viewport editor, reached via AppChrome.tsx's FULL_BLEED_PATTERN (no admin chrome around it):
// a top bar, ONE 320px left panel (Sections / Design / Settings, with drill-in) and the preview,
// which takes all the remaining width.
export default function ThemeBuilderPage() {
  const params = useParams<{ themeId: string }>();
  const themeId = Number(params.themeId);
  const editor = useThemeEditor(themeId);
  // Full Shop, not just its subdomain: PreviewFrame needs domainType/customDomain too, to build the
  // real per-shop preview address (see its own comment).
  const [shop, setShop] = useState<Shop | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    getShop()
      .then(setShop)
      .catch(() => {});
  }, []);

  // On a narrow screen, selecting something (in the preview, or by a deep link) opens the drawer on
  // its settings. Adjusted during render when the selection changes (React's "store information from
  // previous renders" pattern), not in an effect.
  const { selectedId, scrollRequest } = editor;
  const [lastSelectedId, setLastSelectedId] = useState<string | null>(selectedId);
  const [lastRequest, setLastRequest] = useState(scrollRequest);
  if (selectedId !== lastSelectedId || scrollRequest !== lastRequest) {
    setLastSelectedId(selectedId);
    setLastRequest(scrollRequest);
    if ((selectedId || scrollRequest !== lastRequest) && typeof window !== "undefined" && typeof window.matchMedia === "function" && !window.matchMedia(WIDE_QUERY).matches) {
      setDrawerOpen(true);
    }
  }

  if (editor.loading || !editor.config || !shop) {
    return <PageLoader />;
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-page">
      <BuilderTopBar
        editor={editor}
        shopName={shop.displayName?.trim() || shop.name}
        panelOpen={drawerOpen}
        onTogglePanel={() => setDrawerOpen((v) => !v)}
      />
      {/* Below 768px the page selector does not fit in the bar: its own row, with the preview. */}
      <div className={`flex shrink-0 items-center border-b border-border bg-surface px-2 py-1.5 dark:border-white/10 dark:bg-zinc-900 md:hidden ${drawerOpen ? "hidden" : ""}`}>
        <PreviewPageSelector previewPath={editor.previewPath} setPreviewPath={editor.setPreviewPath} />
      </div>
      <div className="relative flex min-h-0 flex-1">
        {drawerOpen && (
          <div aria-hidden className="absolute inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setDrawerOpen(false)} />
        )}
        <aside
          aria-label="Theme builder panel"
          data-testid="builder-panel"
          className={`absolute inset-y-0 start-0 z-40 w-full md:w-[min(320px,88vw)] md:border-e border-border shadow-xl max-md:shadow-none md:transition-transform dark:border-white/10 lg:static lg:z-auto lg:w-[320px] lg:shrink-0 lg:shadow-none ${
            drawerOpen ? "" : "max-lg:invisible max-lg:-translate-x-full max-lg:rtl:translate-x-full"
          }`}
        >
          <BuilderPanel editor={editor} />
        </aside>
        <main className="min-w-0 flex-1">
          <PreviewFrame editor={editor} shop={shop} />
        </main>
      </div>
      <nav aria-label="Theme builder" className="z-40 shrink-0 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] dark:border-white/10 dark:bg-zinc-900 md:hidden">
        <div className="mx-auto flex h-[68px] items-center px-2">
          {PHONE_VIEWS.map(({ key, label, Icon }) => {
            const on = drawerOpen ? editor.panelTab === key : key === "preview";
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  if (key !== "preview" && editor.panelTab !== key) editor.switchTab(key);
                  setDrawerOpen(key !== "preview");
                }}
                className={`flex h-[60px] min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[12.5px] font-semibold ${on ? "text-accent-text" : "text-text-muted"}`}
              >
                <span className={`flex h-[30px] w-[54px] items-center justify-center rounded-full ${on ? "bg-accent-tint dark:bg-accent/25" : ""}`}>
                  <Icon className="size-[21px]" strokeWidth={1.9} aria-hidden />
                </span>
                {label}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
