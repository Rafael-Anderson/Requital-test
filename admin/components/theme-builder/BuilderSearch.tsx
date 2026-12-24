"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { search, searchIndex, type SearchHit } from "@/lib/theme/search";
import type { ThemeEditorState } from "@/lib/useThemeEditor";
import { TEXT_INPUT } from "./fields/styles";
import Modal from "@/components/ui/Modal";

/** Find a setting by a word and go straight to it (Ctrl+K). */
export default function BuilderSearch({ editor, onClose }: { editor: ThemeEditorState; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const { config, older } = editor;
  const index = useMemo(() => (config ? searchIndex(config, older) : []), [config, older]);
  const hits = useMemo(() => search(index, query), [index, query]);

  function go(hit: SearchHit, close: () => void) {
    if ("page" in hit.open) editor.openPage(hit.open.page);
    else editor.select(hit.open.id);
    editor.pointAt(hit.path);
    close();
  }

  return (
    <Modal onClose={onClose} title="Find a setting" size="sm">
      {(close) => (
        <div>
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-text-faint" aria-hidden />
            <input
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setAt(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") setAt((v) => Math.min(hits.length - 1, v + 1));
                else if (e.key === "ArrowUp") setAt((v) => Math.max(0, v - 1));
                else if (e.key === "Enter" && hits[at]) go(hits[at], close);
                else return;
                e.preventDefault();
              }}
              role="combobox"
              aria-expanded={hits.length > 0}
              aria-controls="builder-search-results"
              aria-activedescendant={hits[at] ? `hit-${at}` : undefined}
              aria-label="Find a setting"
              placeholder="For example: button colour"
              className={`${TEXT_INPUT} ps-9`}
            />
          </div>
          <ul id="builder-search-results" role="listbox" aria-label="Settings" className="mt-2 max-h-[50vh] overflow-y-auto">
            {hits.map((h, i) => (
              <li key={h.key} id={`hit-${i}`} role="option" aria-selected={i === at}>
                <button type="button" onClick={() => go(h, close)} onMouseEnter={() => setAt(i)} className={`w-full cursor-pointer rounded-lg px-3 py-2 text-start max-md:min-h-13 ${i === at ? "bg-accent-tint dark:bg-accent/20" : ""}`}>
                  <span className="block text-sm font-medium max-md:text-base">{h.label}</span>
                  <span className="block truncate text-xs text-text-muted max-md:text-sm">{h.place}</span>
                </button>
              </li>
            ))}
          </ul>
          {query.trim() && hits.length === 0 && <p className="px-3 py-6 text-center text-sm text-text-muted">Nothing with these words. Try another word, like “photo” or “menu”.</p>}
        </div>
      )}
    </Modal>
  );
}
