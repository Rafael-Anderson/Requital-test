"use client";

import { useState } from "react";
import { ChevronRight, Loader2 } from "lucide-react";
import { DESIGN_PAGES, designPage } from "@/lib/theme/schema";
import { useTemplates } from "@/lib/theme/shop-data";
import type { ThemeEditorState } from "@/lib/useThemeEditor";
import FieldList from "./fields/FieldList";
import { TemplateDrawing } from "./TemplateCard";

function Templates({ editor }: { editor: ThemeEditorState }) {
  const templates = useTemplates();
  const [busy, setBusy] = useState<string | null>(null);
  const shown = editor.proposal?.kind === "template" ? editor.proposal.key : null;
  if (!templates.length) return null;
  return (
    <section className="border-b border-border-light px-4 pb-4 pt-4 dark:border-white/10">
      <h3 className="text-sm font-semibold max-md:text-base">Change the whole look</h3>
      <p className="mb-3 mt-0.5 text-xs leading-snug text-text-muted max-md:text-sm">Your own words, photos, products and menu stay. You see it first and decide.</p>
      <div className="grid grid-cols-2 gap-2.5">
        {templates.map((t) => (
          <button
            key={t.key}
            type="button"
            disabled={busy !== null}
            title={t.blurb}
            aria-label={`Look at ${t.name}`}
            onClick={async () => {
              setBusy(t.key);
              await editor.showTemplate(t.key, t.name);
              setBusy(null);
            }}
            aria-pressed={shown === t.key}
            className={`relative cursor-pointer rounded-xl transition-transform hover:ring-2 hover:ring-accent active:scale-[0.98] disabled:cursor-wait ${shown === t.key ? "ring-2 ring-accent" : ""}`}
          >
            <TemplateDrawing template={t} className="h-24 w-full" />
            {busy === t.key && (
              <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-white/70 dark:bg-black/50">
                <Loader2 className="size-5 animate-spin text-accent" aria-label="Loading" />
              </span>
            )}
          </button>
        ))}
      </div>
    </section>
  );
}

export default function DesignPanel({ editor }: { editor: ThemeEditorState }) {
  const page = designPage(editor.view.page);
  if (page) {
    return (
      <div className="px-4 pb-6 pt-4">
        <FieldList key={page.id} editor={editor} scope={{ kind: "global" }} fields={page.fields} />
      </div>
    );
  }
  const headings = [...new Set(DESIGN_PAGES.map((p) => p.heading))];
  return (
    <div data-testid="builder-list-design" className="pb-6">
      <Templates editor={editor} />
      {/* Looking at a template: go through the others too, but not into settings you do not see. */}
      <fieldset disabled={!!editor.proposal} className={`min-w-0 ${editor.proposal ? "opacity-40" : ""}`}>
      {headings.map((h) => (
        <section key={h} className="px-2 pt-4">
          <h3 className="px-2 pb-1 text-xs font-medium text-text-muted max-md:text-sm">{h}</h3>
          {DESIGN_PAGES.filter((p) => p.heading === h).map((p) => (
            <button
              key={p.id}
              type="button"
              data-design-page={p.id}
              onClick={() => editor.openPage(p.id)}
              className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-2 text-start transition-colors hover:bg-black/[0.03] max-md:min-h-14 dark:hover:bg-white/5"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-semibold leading-tight max-md:text-base">{p.title}</span>
                <span className="mt-0.5 block truncate text-xs text-text-muted max-md:text-sm">{p.about}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-text-faint rtl:rotate-180" aria-hidden />
            </button>
          ))}
        </section>
      ))}
      </fieldset>
    </div>
  );
}
