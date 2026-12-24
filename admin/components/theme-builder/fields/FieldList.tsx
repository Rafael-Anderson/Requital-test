"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { isShown, makeCtx, writeField, type Field, type Scope } from "@/lib/theme/schema";
import type { ThemeEditorState } from "@/lib/useThemeEditor";
import FieldControl from "./FieldControl";

/** The settings of one thing: first the ones people need, then folded groups. */
export default function FieldList({ editor, scope, fields }: { editor: ThemeEditorState; scope: Scope; fields: Field[] }) {
  const [open, setOpen] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const { config, older, change, spotlight } = editor;

  // "Show me this setting" from the search: unfold its group, scroll to it and light it up.
  const target = spotlight && fields.some((f) => f.path === spotlight.path) ? spotlight : null;
  const [seen, setSeen] = useState<number | null>(null);
  if (target && seen !== target.nonce) {
    setSeen(target.nonce);
    const group = fields.find((f) => f.path === target.path)?.group;
    if (group && !open.includes(group)) setOpen([...open, group]);
  }
  useEffect(() => {
    if (!target) return;
    const el = [...(box.current?.querySelectorAll<HTMLElement>("[data-field]") ?? [])].find((x) => x.dataset.field === target.path);
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.classList.add("field-spotlight");
    const t = setTimeout(() => el.classList.remove("field-spotlight"), 1800);
    return () => clearTimeout(t);
  }, [target]);

  if (!config) return null;
  const ctx = makeCtx(config, scope, older);
  const shown = fields.filter((f) => isShown(f, ctx));
  const groups = [...new Set(shown.map((f) => f.group))];
  const scopeKey = "id" in scope ? scope.id : scope.kind;

  const draw = (f: Field) => (
    <div key={f.path} data-field={f.path} className="rounded-lg">
      <FieldControl
        field={f}
        ctx={ctx}
        onChange={(value) => {
          // Read again at the moment of the change: two quick changes must not undo each other.
          const now = editor.current();
          if (now) change(writeField(f, makeCtx(now, scope, older), value), `${scopeKey}:${f.path}`);
        }}
        onHeaderLayout={editor.setHeaderLayout}
        onMenuChanged={editor.refreshPreview}
      />
    </div>
  );

  return (
    <div ref={box}>
      <div className="space-y-4 max-md:space-y-5">{shown.filter((f) => !f.group).map(draw)}</div>
      {groups
        .filter((x): x is string => !!x)
        .map((name) => {
          const on = open.includes(name);
          return (
            <section key={name} className="mt-4 border-t border-border-light pt-1 dark:border-white/10">
              <button
                type="button"
                aria-expanded={on}
                onClick={() => setOpen((v) => (on ? v.filter((x) => x !== name) : [...v, name]))}
                className="flex h-10 w-full cursor-pointer items-center justify-between text-start text-[13px] font-semibold max-md:h-12 max-md:text-base"
              >
                {name}
                <ChevronDown className={`size-4 text-text-faint transition-transform ${on ? "rotate-180" : ""}`} aria-hidden />
              </button>
              {on && <div className="space-y-4 pb-2 pt-1 max-md:space-y-5">{shown.filter((f) => f.group === name).map(draw)}</div>}
            </section>
          );
        })}
    </div>
  );
}
