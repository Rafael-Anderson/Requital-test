"use client";

import type { ThemeEditorState } from "@/lib/useThemeEditor";

/** Which language the preview and the panel show. Not shown while a shop without Arabic edits its English. */
export default function LanguageChoice({ editor }: { editor: ThemeEditorState }) {
  return (
    <div role="group" aria-label="Language of the preview" className="flex shrink-0 rounded-lg bg-border-light p-0.5 dark:bg-white/10">
      {([false, true] as const).map((arabic) => (
        <button
          key={String(arabic)}
          type="button"
          aria-pressed={editor.arabic === arabic}
          aria-label={arabic ? "Arabic" : "English"}
          onClick={() => editor.setArabic(arabic)}
          className={`h-7 cursor-pointer rounded-md px-2.5 text-[13px] font-semibold transition-colors max-md:h-11 max-md:text-[15px] ${editor.arabic === arabic ? "bg-surface text-text-primary shadow-sm dark:bg-zinc-700 dark:text-white" : "text-text-muted hover:text-text-primary dark:hover:text-white"}`}
        >
          {arabic ? <span lang="ar">عربي</span> : "English"}
        </button>
      ))}
    </div>
  );
}
