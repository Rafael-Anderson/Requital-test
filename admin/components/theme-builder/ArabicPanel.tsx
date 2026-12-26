"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { isMissing, themeTexts, writeArabic, type ThemeText } from "@/lib/theme/arabic";
import { locate, type ThemeEditorState } from "@/lib/useThemeEditor";
import RichTextBlockEditor from "./RichTextBlockEditor";
import { HELP, LABEL, TEXT_INPUT } from "./fields/styles";

const RTL = { dir: "rtl", lang: "ar" } as const;
const words = (html: string) => html.replace(/<\/(p|li|h\d)>|<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();

function Text({ text, onChange, onFocus }: { text: ThemeText; onChange: (ar: string) => void; onFocus: () => void }) {
  const label = `${text.label} in Arabic`;
  const hint = text.ours ? words(text.ours) : "Not written yet";
  return (
    <div onFocus={onFocus} data-arabic-text={text.path}>
      <p className={LABEL}>{text.label}</p>
      <p lang="en" className="mb-1.5 mt-0.5 line-clamp-3 whitespace-pre-line break-words text-[13px] text-text-muted max-md:text-sm">
        {words(text.en)}
      </p>
      {text.type === "text" ? (
        <input value={text.ar} onChange={(e) => onChange(e.target.value)} placeholder={hint} aria-label={label} className={TEXT_INPUT} {...RTL} />
      ) : text.type === "html" ? (
        <textarea value={text.ar} onChange={(e) => onChange(e.target.value)} rows={3} placeholder={hint} aria-label={label} className={`${TEXT_INPUT} h-auto py-2 max-md:h-auto`} {...RTL} />
      ) : (
        <RichTextBlockEditor blockId={`ar-${text.id}`} mode={text.type === "rich" ? "inline" : "full"} label={label} value={text.ar} onChange={onChange} placeholder={hint} hideLabel arabic />
      )}
      {!text.ar && text.ours && <p className={`mt-1 ${HELP}`}>Our Arabic is used until you write your own.</p>}
    </div>
  );
}

/** The panel while Arabic is chosen: every text of the theme, English above and Arabic below it. */
export default function ArabicPanel({ editor }: { editor: ThemeEditorState }) {
  const { config, view, select, openPage } = editor;
  const [onlyMissing, setOnlyMissing] = useState(false);
  // Kept while "Still in English" is on, so a text does not vanish under the cursor.
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const texts = useMemo(() => (config ? themeTexts(config) : []), [config]);
  const missing = texts.filter(isMissing).length;

  // Something was tapped in the preview: bring its texts into view. Not while typing here.
  const root = useRef<HTMLDivElement>(null);
  const open = view.tab === "sections" ? (view.part ?? view.node) : view.page;
  useEffect(() => {
    if (!open || root.current?.contains(document.activeElement)) return;
    root.current?.querySelector(`[data-node="${CSS.escape(open)}"]`)?.scrollIntoView({ block: "start" });
  }, [open]);

  if (!config) return null;
  const shown = onlyMissing ? texts.filter((t) => isMissing(t) || kept.has(t.id)) : texts;
  const places: { key: string; name: string; texts: ThemeText[] }[] = [];
  for (const t of shown) {
    const key = t.design ? t.node : (locate(config, t.node)?.node ?? t.node);
    if (places.at(-1)?.key === key) places.at(-1)!.texts.push(t);
    else places.push({ key, name: t.place, texts: [t] });
  }

  return (
    <div ref={root} className="flex h-full min-h-0 flex-col bg-surface dark:bg-zinc-900">
      <div className="shrink-0 border-b border-border px-4 py-3 max-md:pe-14 dark:border-white/10">
        <h2 className="text-[15px] font-bold max-md:text-lg">Arabic texts</h2>
        <p className={HELP} aria-live="polite">
          {missing === 0 ? "Every text has Arabic." : `${missing} still in English.`} Colours, photos and layout are the same in both languages.
        </p>
        {(missing > 0 || onlyMissing) && (
          <button
            type="button"
            aria-pressed={onlyMissing}
            onClick={() => {
              setKept(new Set());
              setOnlyMissing(!onlyMissing);
            }}
            className="mt-1 cursor-pointer text-[13px] font-semibold text-accent-text max-md:min-h-11 max-md:text-[15px] dark:text-accent-mid"
          >
            {onlyMissing ? "Show every text" : "Show only what is missing"}
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <fieldset disabled={!!editor.proposal} className="min-w-0">
          {places.map((p) => (
            <section key={p.key} data-node={p.key} className="border-b border-border-light px-4 pb-5 pt-4 dark:border-white/10">
              <h3 className="mb-3 text-[13px] font-semibold max-md:text-base">{p.name}</h3>
              <div className="space-y-4">
                {p.texts.map((t) => (
                  <div key={t.id} data-node={t.node === p.key ? undefined : t.node}>
                    <Text
                      text={t}
                      onChange={(ar) => {
                        const now = editor.current();
                        if (!now) return;
                        setKept((k) => (k.has(t.id) ? k : new Set(k).add(t.id)));
                        editor.change(writeArabic(now, t, ar), `ar:${t.id}`);
                      }}
                      onFocus={() => (t.design ? openPage(t.node) : select(t.node))}
                    />
                  </div>
                ))}
              </div>
            </section>
          ))}
          {places.length === 0 && <p className="px-4 py-10 text-center text-sm text-text-muted">Every text has Arabic.</p>}
        </fieldset>
      </div>
    </div>
  );
}
