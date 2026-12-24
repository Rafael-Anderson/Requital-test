"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Copy, Eye, EyeOff, Plus, Trash2 } from "lucide-react";
import DropdownMenu from "@/components/ui/DropdownMenu";
import {
  ANNOUNCEMENT_FIELDS, ANNOUNCEMENT_ID, FOOTER_FIELDS, FOOTER_ID, HEADER_FIELDS, HEADER_ID, blockFields, containerBlocks, sectionFields, sectionsInOrder, type Field, type Scope,
} from "@/lib/theme/schema";
import { BLOCK_NAMES, addableParts, blockWords, canReorder, kindOf, partsOf } from "@/lib/theme/sections";
import type { ThemeEditorState } from "@/lib/useThemeEditor";
import AddSection from "./AddSection";
import FieldList from "./fields/FieldList";
import { ICON_BUTTON } from "./fields/styles";

/** The words, photos and buttons inside a section: one row each, unfolding into its settings. */
function Parts({ editor, container }: { editor: ThemeEditorState; container: string }) {
  const { config, view } = editor;
  const open = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (view.part) open.current?.scrollIntoView({ block: "nearest" });
  }, [view.part]);
  if (!config) return null;

  const section = config.sections.find((s) => s.id === container);
  const kind = kindOf(container, section);
  const blocks = containerBlocks(config, container);
  const parts = partsOf(kind, blocks);
  const addable = addableParts(kind, blocks);
  if (!parts.length && !addable.length) return null;
  const movable = parts.filter((p) => canReorder(kind, p.block.type)).map((p) => p.block.id);

  return (
    <section className="border-b border-border-light px-4 pb-4 pt-3 dark:border-white/10">
      <h3 className="mb-2 text-[13px] font-semibold max-md:text-base">What is in it</h3>
      <div className="space-y-1.5">
        {parts.map(({ block, parentId }) => {
          const on = view.part === block.id;
          const at = movable.indexOf(block.id);
          const parentHidden = parentId ? blocks.find((b) => b.id === parentId)?.visible === false : false;
          const visible = block.visible && !parentHidden;
          const name = BLOCK_NAMES[block.type] ?? block.type;
          const words = blockWords(block);
          return (
            <div key={block.id} ref={on ? open : undefined} data-part={block.type} className={`rounded-xl border transition-colors ${on ? "border-accent" : "border-border dark:border-white/10"}`}>
              <div className="flex items-center pe-1">
                <button type="button" aria-expanded={on} onClick={() => editor.openPart(on ? null : block.id)} className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-3 py-2.5 text-start max-md:min-h-13 ${visible ? "" : "opacity-50"}`}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold leading-tight max-md:text-[15px]">{name}</span>
                    {words && <span className="mt-0.5 block truncate text-xs text-text-muted max-md:text-sm">{words}</span>}
                  </span>
                  <ChevronDown className={`size-4 shrink-0 text-text-faint transition-transform ${on ? "rotate-180" : ""}`} aria-hidden />
                </button>
                <button type="button" className={ICON_BUTTON} aria-label={visible ? `Hide ${name}` : `Show ${name}`} onClick={() => editor.togglePart(container, block.id)}>
                  {visible ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
                </button>
              </div>
              {on && (
                <div className="border-t border-border-light px-3 pb-3 pt-3.5 dark:border-white/10">
                  <FieldList editor={editor} scope={{ kind: "block", container, id: block.id }} fields={blockFields(block.type, container, section)} />
                  <div className="mt-4 flex items-center gap-1 border-t border-border-light pt-2 dark:border-white/10">
                    {movable.length > 1 && at >= 0 && (
                      <>
                        <button type="button" className={ICON_BUTTON} aria-label={`Move ${name} up`} disabled={at === 0} onClick={() => editor.shiftPart(container, block.id, -1, movable)}>
                          <ArrowUp className="size-4" />
                        </button>
                        <button type="button" className={ICON_BUTTON} aria-label={`Move ${name} down`} disabled={at === movable.length - 1} onClick={() => editor.shiftPart(container, block.id, 1, movable)}>
                          <ArrowDown className="size-4" />
                        </button>
                      </>
                    )}
                    <button type="button" onClick={() => editor.removePart(container, block.id)} className="ms-auto flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-text-muted hover:bg-danger-bg hover:text-danger-text max-md:h-11 max-md:text-[15px] dark:hover:bg-red-950">
                      <Trash2 className="size-4" aria-hidden />
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {addable.length > 0 && (
        <div className="mt-2 [&>div]:block">
          <DropdownMenu
            align="left"
            title="Add to this section"
            panelClassName="w-full"
            trigger={({ toggle }) => (
              <button type="button" onClick={toggle} className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed border-border text-[13px] font-semibold text-accent-text hover:border-accent hover:bg-accent-tint max-md:h-12 max-md:text-[15px] dark:border-white/20 dark:text-accent-mid dark:hover:bg-accent/15">
                <Plus className="size-4" aria-hidden />
                Add
              </button>
            )}
          >
            {(close) =>
              addable.map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => {
                    close();
                    editor.createPart(container, type);
                  }}
                  className="flex w-full cursor-pointer items-center px-3 py-2 text-start text-sm hover:bg-black/5 dark:hover:bg-white/10"
                >
                  {BLOCK_NAMES[type] ?? type}
                </button>
              ))
            }
          </DropdownMenu>
        </div>
      )}
    </section>
  );
}

const CHROME: Record<string, { fields: Field[]; scope: Scope; hint?: string }> = {
  [HEADER_ID]: { fields: HEADER_FIELDS, scope: { kind: "header" } },
  [FOOTER_ID]: { fields: FOOTER_FIELDS, scope: { kind: "footer" } },
  [ANNOUNCEMENT_ID]: { fields: ANNOUNCEMENT_FIELDS, scope: { kind: "header" } },
};

export default function SectionPanel({ editor, id }: { editor: ThemeEditorState; id: string }) {
  const [adding, setAdding] = useState(false);
  const { config } = editor;
  if (!config) return null;

  const chrome = CHROME[id];
  if (chrome) {
    return (
      <div>
        {id !== ANNOUNCEMENT_ID && <Parts editor={editor} container={id} />}
        <div className="px-4 pb-6 pt-4">
          <FieldList editor={editor} scope={chrome.scope} fields={chrome.fields} />
        </div>
      </div>
    );
  }

  const section = config.sections.find((s) => s.id === id);
  if (!section) return null;
  const ids = sectionsInOrder(config).map((s) => s.id);
  const at = ids.indexOf(id);
  const action = "flex h-10 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg text-xs font-medium text-text-muted transition-colors hover:bg-black/5 hover:text-text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-30 max-md:h-13 max-md:text-xs dark:hover:bg-white/10 dark:hover:text-white";

  return (
    <div>
      <div className="flex gap-0.5 border-b border-border-light px-2 py-1.5 dark:border-white/10" role="toolbar" aria-label="This section">
        <button type="button" className={action} disabled={at <= 0} aria-label="Move section up" onClick={() => editor.moveSection(id, -1)}>
          <ArrowUp className="size-4" aria-hidden />
          Up
        </button>
        <button type="button" className={action} disabled={at >= ids.length - 1} aria-label="Move section down" onClick={() => editor.moveSection(id, 1)}>
          <ArrowDown className="size-4" aria-hidden />
          Down
        </button>
        <button type="button" className={action} aria-label={section.visible ? "Hide section" : "Show section"} onClick={() => editor.toggleSection(id)}>
          {section.visible ? <Eye className="size-4" aria-hidden /> : <EyeOff className="size-4" aria-hidden />}
          {section.visible ? "Hide" : "Show"}
        </button>
        <button type="button" className={action} aria-label="Copy section" onClick={() => editor.duplicateSection(id)}>
          <Copy className="size-4" aria-hidden />
          Copy
        </button>
        <button type="button" className={action} aria-label="Add a section below" onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden />
          Add
        </button>
        <button type="button" className={`${action} hover:!bg-danger-bg hover:!text-danger-text dark:hover:!bg-red-950`} aria-label="Delete section" onClick={() => editor.removeSection(id)}>
          <Trash2 className="size-4" aria-hidden />
          Delete
        </button>
      </div>
      {!section.visible && <p className="mx-4 mt-3 rounded-xl bg-warning-bg px-3 py-2.5 text-[13px] text-warning-text max-md:text-sm">This section is hidden. Shoppers do not see it.</p>}
      <Parts editor={editor} container={id} />
      <div className="px-4 pb-6 pt-4">
        <FieldList editor={editor} scope={{ kind: "section", id }} fields={sectionFields(section.type)} />
      </div>
      {adding && <AddSection onClose={() => setAdding(false)} onPick={(type) => editor.addSection(type, at + 1)} />}
    </div>
  );
}
