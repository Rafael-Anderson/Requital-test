"use client";

import { useLayoutEffect, useRef } from "react";
import { ArrowLeft } from "lucide-react";
import { ANNOUNCEMENT_ID, FOOTER_ID, HEADER_ID, designPage } from "@/lib/theme/schema";
import { sectionInfo } from "@/lib/theme/sections";
import { SECTION_TYPE_LABELS } from "@/lib/types";
import type { BuilderTab, ThemeEditorState } from "@/lib/useThemeEditor";
import DesignPanel from "./DesignPanel";
import SectionList from "./SectionList";
import SectionPanel from "./SectionPanel";

const TABS: { key: BuilderTab; label: string }[] = [
  { key: "sections", label: "Sections" },
  { key: "design", label: "Design" },
];
const CHROME_NAMES: Record<string, string> = { [HEADER_ID]: "Header", [FOOTER_ID]: "Footer", [ANNOUNCEMENT_ID]: "Announcement bar" };

/** The one panel: a list (Sections or Design), and what you opened from it. */
export default function BuilderPanel({ editor }: { editor: ThemeEditorState }) {
  const { view, config } = editor;
  const scroller = useRef<HTMLDivElement>(null);
  const places = useRef<Record<string, number>>({});
  const opened = view.tab === "sections" ? view.node : view.page;
  const place = opened ? `${view.tab}:${opened}` : view.tab;

  // Coming back to a list puts it where you left it; something newly opened starts at its top.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = opened ? 0 : (places.current[place] ?? 0);
  }, [place, opened]);

  if (!config) return null;
  const section = config.sections.find((s) => s.id === view.node);
  const title = view.tab === "design" ? designPage(view.page)?.title : view.node ? (CHROME_NAMES[view.node] ?? (section && (sectionInfo(section.type)?.name ?? SECTION_TYPE_LABELS[section.type]))) : undefined;

  // The design list locks its own rows, so the templates in it can still be compared.
  const locked = !!editor.proposal && !(view.tab === "design" && !view.page);

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface dark:bg-zinc-900">
      {opened ? (
        <div className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-1.5 max-md:h-14 dark:border-white/10">
          <button type="button" onClick={editor.back} aria-label="Back to the list" className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-black/5 max-md:size-11 dark:hover:bg-white/10">
            <ArrowLeft className="size-4.5 rtl:rotate-180" />
          </button>
          <h2 data-testid="builder-drill-title" className="min-w-0 truncate text-[15px] font-bold max-md:text-lg">
            {title}
          </h2>
        </div>
      ) : (
        <div role="tablist" aria-label="Builder" className="flex h-12 shrink-0 gap-5 border-b border-border px-4 max-md:hidden dark:border-white/10">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={view.tab === t.key}
              onClick={() => editor.openTab(t.key)}
              className={`relative cursor-pointer text-sm font-semibold transition-colors ${view.tab === t.key ? "text-text-primary dark:text-white" : "text-text-muted hover:text-text-primary dark:hover:text-white"}`}
            >
              {t.label}
              {view.tab === t.key && <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-accent" />}
            </button>
          ))}
        </div>
      )}
      <div
        ref={scroller}
        onScroll={(e) => {
          if (!opened) places.current[view.tab] = e.currentTarget.scrollTop;
        }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        data-testid={opened ? "builder-drill-in" : undefined}
      >
        {/* While a template or an old version is being shown, the settings would edit something you do not see. */}
        <fieldset disabled={locked} className={`min-w-0 ${locked ? "opacity-40" : ""}`}>
          {view.tab === "design" ? <DesignPanel editor={editor} /> : view.node ? <SectionPanel key={view.node} editor={editor} id={view.node} /> : <SectionList editor={editor} />}
        </fieldset>
      </div>
    </div>
  );
}
