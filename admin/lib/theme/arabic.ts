// The Arabic of a theme. It lives in the theme beside the English it belongs to:
//   { "text": "New in", "ar": { "text": "..." } }
// (backend/src/themes/theme-arabic.ts puts it in place for a visitor reading Arabic.)
// This lists every text a theme has, so the builder can show both languages and what is missing.
import type { ThemeConfig } from "../types";
import { THEME_TEXTS } from "./arabic-starter.generated";
import {
  ANNOUNCEMENT_FIELDS, ANNOUNCEMENT_ID, DESIGN_PAGES, FOOTER_FIELDS, FOOTER_ID, HEADER_FIELDS, HEADER_ID,
  blockFields, containerBlocks, isShown, makeCtx, readAt, sectionFields, sectionsInOrder, writeAt,
  type Ctx, type Field, type FieldType, type Scope,
} from "./schema";
import { BLOCK_NAMES, kindOf, partsOf, sectionInfo } from "./sections";

export interface ThemeText {
  id: string;
  /** What opening it means in the builder: a section, a part, or a design page. */
  node: string;
  design: boolean;
  /** Whose text it is: "Hero", "Footer". */
  place: string;
  label: string;
  type: "text" | "rich" | "richBlock" | "html";
  en: string;
  /** What the owner wrote; empty when nothing. */
  ar: string;
  /** Our own Arabic, used while the text is still one our template came with. */
  ours?: string;
  scope: Scope;
  path: string;
}

/** Texts inside a list: which key of each row is a text, and what to call it. */
const ROWS: Partial<Record<FieldType, [key: string, label: string]>> = {
  slides: ["alt", "Description of photo"],
  links: ["label", "Link"],
  tabs: ["label", "Tab"],
  floatingButtons: ["label", "Button"],
};
const ONE = new Set<FieldType>(["text", "rich", "richBlock", "html"]);

const plain = (html: string) => html.replace(/<[^>]*>|&\w+;/g, " ").trim();
/** "50%" needs no Arabic and neither does a text already written in it. */
export const needsArabic = (html: string): boolean => {
  const words = plain(html).replace(/\{\w+\}/g, "");
  return /\p{L}/u.test(words) && (/[A-Za-z]/.test(words) || !/[\u0600-\u06ff]/.test(words));
};

const beside = (path: string) => {
  const at = path.lastIndexOf(".") + 1;
  return `${path.slice(0, at)}ar.${path.slice(at)}`;
};

function textsIn(c: Ctx, fields: Field[], at: { node: string; design?: boolean; place: string; label?: string }): ThemeText[] {
  const out: ThemeText[] = [];
  const add = (scope: Scope, path: string, label: string, type: ThemeText["type"], en: unknown, ar: unknown) => {
    if (typeof en !== "string" || !needsArabic(en)) return;
    out.push({
      id: `${JSON.stringify(scope)}:${path}`,
      node: at.node,
      design: !!at.design,
      place: at.place,
      label,
      type,
      en,
      ar: typeof ar === "string" ? ar : "",
      ours: Object.hasOwn(THEME_TEXTS, en) ? THEME_TEXTS[en] : undefined,
      scope,
      path,
    });
  };
  for (const f of fields) {
    if (!(ONE.has(f.type) || ROWS[f.type] || f.type === "messages") || !isShown(f, c)) continue;
    const scope: Scope = f.at ? { kind: f.at } : c.scope;
    const saved = readAt(c, scope, f.path);
    if (ONE.has(f.type)) {
      const label = at.label && fields.filter((x) => ONE.has(x.type)).length === 1 ? at.label : at.label ? `${at.label}: ${f.label}` : f.label;
      add(scope, f.path, label, f.type as ThemeText["type"], saved, readAt(c, scope, beside(f.path)));
    } else if (f.type === "messages" && Array.isArray(saved)) {
      saved.forEach((m, i) => add(scope, `${f.path}.${i}`, `Message ${i + 1}`, "text", m, (readAt(c, scope, beside(f.path)) as unknown[] | undefined)?.[i]));
    } else if (ROWS[f.type] && Array.isArray(saved)) {
      const [key, name] = ROWS[f.type]!;
      (saved as Record<string, unknown>[]).forEach((row, i) =>
        add(scope, `${f.path}.${i}.${key}`, `${name} ${i + 1}`, "text", row?.[key], (row?.ar as Record<string, unknown> | undefined)?.[key]),
      );
    }
  }
  return out;
}

/** Every text shoppers can see, from the top of the page to the bottom. What is hidden is left out. */
export function themeTexts(config: ThemeConfig): ThemeText[] {
  const container = (id: string, place: string, fields: Field[], scope: Scope): ThemeText[] => {
    const section = config.sections.find((s) => s.id === id);
    const parts = partsOf(kindOf(id, section), containerBlocks(config, id)).filter((p) => p.block.visible);
    return [
      ...textsIn(makeCtx(config, scope), fields, { node: id, place }),
      ...parts.flatMap((p) =>
        textsIn(makeCtx(config, { kind: "block", container: id, id: p.block.id }), blockFields(p.block.type, id, section), {
          node: p.block.id,
          place,
          label: BLOCK_NAMES[p.block.type] ?? p.block.type,
        }),
      ),
    ];
  };
  return [
    ...textsIn(makeCtx(config, { kind: "header" }), ANNOUNCEMENT_FIELDS, { node: ANNOUNCEMENT_ID, place: "Announcement bar" }),
    ...container(HEADER_ID, "Header", HEADER_FIELDS, { kind: "header" }),
    ...sectionsInOrder(config)
      .filter((s) => s.visible)
      .flatMap((s) => container(s.id, sectionInfo(s.type)?.name ?? s.type, sectionFields(s.type), { kind: "section", id: s.id })),
    ...container(FOOTER_ID, "Footer", FOOTER_FIELDS, { kind: "footer" }),
    ...DESIGN_PAGES.flatMap((p) => textsIn(makeCtx(config, { kind: "global" }), p.fields, { node: p.id, design: true, place: p.title })),
  ];
}

export const isMissing = (t: ThemeText): boolean => !plain(t.ar) && !t.ours;

/** Writes one Arabic text. An empty one takes it away, and the shopper reads the English (or our own words). */
export function writeArabic(config: ThemeConfig, t: ThemeText, ar: string): ThemeConfig {
  const c = makeCtx(config, t.scope);
  const value = plain(ar) ? ar : undefined;
  const message = /^(.*\bmessages)\.(\d+)$/.exec(t.path);
  if (!message) return writeAt(c, t.scope, beside(t.path), value);
  const english = readAt(c, t.scope, message[1]) as unknown[];
  const saved = readAt(c, t.scope, beside(message[1])) as unknown[] | undefined;
  return writeAt(c, t.scope, beside(message[1]), english.map((_, i) => (i === Number(message[2]) ? (value ?? "") : (saved?.[i] ?? ""))));
}
