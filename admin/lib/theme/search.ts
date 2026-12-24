// "Search settings": every setting of the schema that can show for this theme right now.
import { ANNOUNCEMENT_FIELDS, ANNOUNCEMENT_ID, DESIGN_PAGES, FOOTER_FIELDS, FOOTER_ID, HEADER_FIELDS, HEADER_ID, blockFields, containerBlocks, isShown, makeCtx, sectionFields, sectionsInOrder, type Field, type OlderLook, type Scope } from "./schema";
import { BLOCK_NAMES, blockWords, kindOf, partsOf, sectionInfo } from "./sections";
import type { ThemeConfig } from "../types";

export interface SearchHit {
  key: string;
  label: string;
  /** Where it is, for people: "Header", "Design, Fonts". */
  place: string;
  path: string;
  /** What to open: an id for `select`, or a design page. */
  open: { id: string } | { page: string };
}

export function searchIndex(config: ThemeConfig, older?: OlderLook): SearchHit[] {
  const hits: SearchHit[] = [];
  const add = (fields: Field[], scope: Scope, place: string, open: SearchHit["open"]) => {
    const ctx = makeCtx(config, scope, older);
    for (const f of fields) {
      if (f.type === "note" || !isShown(f, ctx)) continue;
      hits.push({ key: `${place}|${f.path}|${"id" in open ? open.id : open.page}`, label: f.label, place: f.group ? `${place}, ${f.group}` : place, path: f.path, open });
    }
  };
  const parts = (container: string, place: string) => {
    const section = config.sections.find((s) => s.id === container);
    for (const { block } of partsOf(kindOf(container, section), containerBlocks(config, container))) {
      const words = blockWords(block);
      const name = `${place}, ${BLOCK_NAMES[block.type] ?? block.type}${words ? ` “${words.slice(0, 24)}”` : ""}`;
      add(blockFields(block.type, container, section), { kind: "block", container, id: block.id }, name, { id: block.id });
    }
  };
  add(ANNOUNCEMENT_FIELDS, { kind: "header" }, "Announcement bar", { id: ANNOUNCEMENT_ID });
  add(HEADER_FIELDS, { kind: "header" }, "Header", { id: HEADER_ID });
  parts(HEADER_ID, "Header");
  for (const p of DESIGN_PAGES) add(p.fields, { kind: "global" }, p.title, { page: p.id });
  for (const s of sectionsInOrder(config)) {
    const name = sectionInfo(s.type)?.name ?? s.type;
    add(sectionFields(s.type), { kind: "section", id: s.id }, name, { id: s.id });
    parts(s.id, name);
  }
  add(FOOTER_FIELDS, { kind: "footer" }, "Footer", { id: FOOTER_ID });
  parts(FOOTER_ID, "Footer");
  return hits;
}

// Words people type that are not in a label.
const ALSO: [RegExp, string][] = [
  [/colou?r|theme colou?r|palette/, "colour colours background"],
  [/size|big|small/, "size height width"],
  [/round|corner|radius/, "corners roundness rounded"],
  [/picture|image|banner|slide/, "photo photos"],
  [/basket|bag/, "cart"],
  [/animat|motion|move/, "movement appears moving"],
  [/letter|typeface|typo/, "font fonts"],
  [/navigation|links/, "menu links"],
];

export function search(index: SearchHit[], query: string, limit = 30): SearchHit[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const scored = index.flatMap((hit) => {
    const label = hit.label.toLowerCase();
    const place = hit.place.toLowerCase();
    let score = 0;
    for (const w of words) {
      const like = ALSO.find(([re]) => re.test(w))?.[1].split(" ") ?? [];
      if (label.startsWith(w)) score += 6;
      else if (label.includes(w)) score += 4;
      else if (place.includes(w)) score += 2;
      else if (like.some((x) => label.includes(x))) score += 2;
      else if (like.some((x) => place.includes(x))) score += 1;
      else return [];
    }
    return [{ hit, score }];
  });
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.hit);
}
