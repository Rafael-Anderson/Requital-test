"use client";

import { useState } from "react";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Eye, EyeOff, GripVertical, Plus } from "lucide-react";
import { ANNOUNCEMENT_FIELDS, ANNOUNCEMENT_ID, FOOTER_ID, HEADER_ID, makeCtx, sectionsInOrder, writeField } from "@/lib/theme/schema";
import { sectionInfo, sectionWords } from "@/lib/theme/sections";
import { SECTION_TYPE_LABELS, type AnnouncementBarConfig, type ThemeSection } from "@/lib/types";
import type { ThemeEditorState } from "@/lib/useThemeEditor";
import AddSection from "./AddSection";
import SectionDrawing from "./SectionDrawing";
import { ICON_BUTTON } from "./fields/styles";

const nameOf = (s: ThemeSection) => sectionInfo(s.type)?.name ?? SECTION_TYPE_LABELS[s.type] ?? s.type;

function RowBody({ type, name, words, dim, onOpen, testId }: { type: string; name: string; words?: string; dim?: boolean; onOpen: () => void; testId: string }) {
  return (
    <button type="button" data-testid={testId} onClick={onOpen} className={`flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-1.5 text-start max-md:py-2 ${dim ? "opacity-50" : ""}`}>
      <SectionDrawing type={type} mini className="h-9 w-14 shrink-0 max-md:h-11 max-md:w-16" />
      <span className="min-w-0">
        <span className="block truncate text-[13.5px] font-semibold leading-tight max-md:text-base">{name}</span>
        {words && <span className="mt-0.5 block truncate text-xs text-text-muted max-md:text-sm">{words}</span>}
      </span>
    </button>
  );
}

const EyeButton = ({ on, name, onClick }: { on: boolean; name: string; onClick: () => void }) => (
  <button type="button" className={ICON_BUTTON} aria-label={on ? `Hide ${name}` : `Show ${name}`} aria-pressed={!on} onClick={onClick}>
    {on ? <Eye className="size-4" /> : <EyeOff className="size-4 text-text-faint" />}
  </button>
);

const ROW = "flex items-center gap-1 rounded-xl pe-1 transition-colors hover:bg-black/[0.03] dark:hover:bg-white/5";

function SortableRow({ section, editor, onInsert }: { section: ThemeSection; editor: ThemeEditorState; onInsert: () => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: section.id });
  const name = nameOf(section);
  return (
    <div ref={setNodeRef} data-section-row={section.type} style={{ transform: CSS.Translate.toString(transform), transition }} className={`group/row relative ${isDragging ? "z-10" : ""}`}>
      {/* A new section exactly here; on a phone the same is in the section's own menu. */}
      <button
        type="button"
        onClick={onInsert}
        aria-label={`Add a section above ${name}`}
        className="absolute inset-x-8 -top-2.5 z-10 flex h-5 cursor-pointer items-center opacity-0 transition-opacity focus-visible:opacity-100 group-hover/row:opacity-100 max-md:hidden"
      >
        <span className="h-px flex-1 bg-accent" />
        <span className="flex size-5 items-center justify-center rounded-full bg-accent text-white">
          <Plus className="size-3" aria-hidden />
        </span>
        <span className="h-px flex-1 bg-accent" />
      </button>
      <div className={`${ROW} ${isDragging ? "bg-surface shadow-lg ring-1 ring-accent dark:bg-zinc-800" : ""}`}>
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Move ${name}`}
          className="flex h-10 w-7 shrink-0 cursor-grab touch-none items-center justify-center text-text-faint active:cursor-grabbing max-md:h-14 max-md:w-11"
        >
          <GripVertical className="size-4" aria-hidden />
        </button>
        <RowBody type={section.type} name={name} words={sectionWords(section)} dim={!section.visible} onOpen={() => editor.select(section.id)} testId="section-row" />
        <EyeButton on={section.visible} name={name} onClick={() => editor.toggleSection(section.id)} />
      </div>
    </div>
  );
}

/** The home page from top to bottom, with the parts that are on every page around it. */
export default function SectionList({ editor }: { editor: ThemeEditorState }) {
  const [adding, setAdding] = useState<number | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const { config } = editor;
  if (!config) return null;

  const sections = sectionsInOrder(config);
  const ids = sections.map((s) => s.id);
  const bar = config.header.settings.announcementBar as AnnouncementBarConfig | undefined;

  function dropped({ active, over }: DragEndEvent) {
    editor.setIsDragging(false);
    if (!over || active.id === over.id) return;
    const next = [...ids];
    next.splice(ids.indexOf(String(active.id)), 1);
    next.splice(ids.indexOf(String(over.id)), 0, String(active.id));
    editor.orderSections(next);
  }

  const fixed = "ps-7 max-md:ps-11";
  return (
    <div data-testid="builder-list-sections" className="px-2 pb-6 pt-3">
      <p className="px-2 pb-1 text-xs font-medium text-text-muted max-md:text-sm">On every page</p>
      <div className={`${ROW} ${fixed}`}>
        <RowBody type="announcement_bar" name="Announcement bar" words={bar?.enabled ? bar.messages?.find(Boolean) : "Off"} dim={!bar?.enabled} onOpen={() => editor.select(ANNOUNCEMENT_ID)} testId="announcement-row" />
        <EyeButton
          on={!!bar?.enabled}
          name="Announcement bar"
          onClick={() => {
            const field = ANNOUNCEMENT_FIELDS[0];
            const ctx = makeCtx(config, { kind: "header" }, editor.older);
            editor.change(writeField(field, ctx, !bar?.enabled));
            if (!bar?.enabled && !bar?.messages?.some(Boolean)) editor.select(ANNOUNCEMENT_ID);
          }}
        />
      </div>
      <div className={`${ROW} ${fixed}`}>
        <RowBody type="header" name="Header" words="Logo, menu and icons" onOpen={() => editor.select(HEADER_ID)} testId="header-row" />
      </div>

      <p className="px-2 pb-1 pt-4 text-xs font-medium text-text-muted max-md:text-sm">Home page</p>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={() => editor.setIsDragging(true)} onDragCancel={() => editor.setIsDragging(false)} onDragEnd={dropped}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <div className="space-y-0.5">
            {sections.map((s, i) => (
              <SortableRow key={s.id} section={s} editor={editor} onInsert={() => setAdding(i)} />
            ))}
          </div>
        </SortableContext>
      </DndContext>
      {sections.length === 0 && <p className="mx-2 rounded-xl bg-page px-3 py-3 text-[13px] text-text-muted max-md:text-sm dark:bg-white/5">Your home page is empty. Add a first section, for example a big photo with words.</p>}
      <button
        type="button"
        onClick={() => setAdding(sections.length)}
        className="mx-2 mt-2 flex h-10 w-[calc(100%-1rem)] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-accent-mid text-sm font-semibold text-accent-text transition-colors hover:bg-accent-tint max-md:h-13 max-md:text-base dark:border-accent/50 dark:text-accent-mid dark:hover:bg-accent/15"
      >
        <Plus className="size-4" aria-hidden />
        Add section
      </button>

      <p className="px-2 pb-1 pt-4 text-xs font-medium text-text-muted max-md:text-sm">On every page</p>
      <div className={`${ROW} ${fixed}`}>
        <RowBody type="footer" name="Footer" words="Links, social icons and the bottom line" onOpen={() => editor.select(FOOTER_ID)} testId="footer-row" />
      </div>

      {adding !== null && <AddSection onClose={() => setAdding(null)} onPick={(type) => editor.addSection(type, adding)} />}
    </div>
  );
}
