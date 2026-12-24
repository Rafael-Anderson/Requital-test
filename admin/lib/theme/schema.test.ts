import { describe, expect, it } from "vitest";
import type { ThemeConfig } from "@/lib/types";
import { BLOCK_FIELDS, blockFields, DESIGN_PAGES, FOOTER_FIELDS, HEADER_FIELDS, makeCtx, readField, sectionFields, writeAt, writeField, type Field } from "./schema";
import { addPart, BLOCK_NAMES, dropPart, newSection, PARTS, partsOf, SECTION_CATALOGUE } from "./sections";

const every: [string, Field[]][] = [
  ["header", HEADER_FIELDS],
  ["footer", FOOTER_FIELDS],
  ...DESIGN_PAGES.map((p): [string, Field[]] => [p.title, p.fields]),
  ...SECTION_CATALOGUE.map((s): [string, Field[]] => [s.name, sectionFields(s.type)]),
  ...Object.keys(BLOCK_FIELDS).map((t): [string, Field[]] => [t, blockFields(t, "x")]),
];

const config = {
  globalSettings: { typography: { h1: {} }, colorSchemes: [] },
  header: { settings: {}, blocks: [] },
  footer: { settings: {}, blocks: [] },
  sections: [{ ...newSection("rich_text"), id: "text" }],
} as unknown as ThemeConfig;

describe("the settings list", () => {
  it.each(every)("%s: every setting is listed once and can be told apart", (_name, fields) => {
    const paths = fields.map((f) => f.path).filter((p) => p !== "$note");
    expect(new Set(paths).size).toBe(paths.length);
    for (const f of fields) {
      if (f.type === "choice" || f.type === "select") expect(new Set(f.options!.map((o) => o.label)).size, f.label).toBe(f.options!.length);
      if (f.type === "slider") expect(f.min!, f.label).toBeLessThan(f.max!);
    }
  });

  it("every section offered in the dialog starts with something in it and every part has a name and settings", () => {
    for (const s of SECTION_CATALOGUE) {
      expect(newSection(s.type).type).toBe(s.type);
      expect(s.about.length).toBeGreaterThan(10);
    }
    for (const parts of Object.values(PARTS)) {
      for (const { type } of parts) {
        expect(BLOCK_NAMES[type], type).toBeTruthy();
        expect(BLOCK_FIELDS[type]?.length, type).toBeGreaterThan(0);
      }
    }
  });

  it("reads an older text width that never looked different as the one it looks like", () => {
    const field = sectionFields("rich_text").find((f) => f.path === "contentWidth")!;
    const scope = { kind: "section", id: "text" } as const;
    const wide = writeAt(makeCtx(config, scope), scope, "contentWidth", "wide");
    expect(readField(field, makeCtx(wide, scope))).toBe("medium");
    expect(wide.sections[0].settings.contentWidth).toBe("wide"); // looking changes nothing
  });

  it("choosing the second photo switches playing all the photos off, which would hide it", () => {
    const field = DESIGN_PAGES.flatMap((p) => p.fields).find((f) => f.path === "animations.cardHoverEffect")!;
    const start = { ...config, globalSettings: { ...config.globalSettings, animations: {}, productCards: { showCarousel: true } } } as unknown as ThemeConfig;
    const write = (v: string) => writeField(field, makeCtx(start, { kind: "global" }), v).globalSettings;
    expect(write("swap")).toMatchObject({ animations: { cardHoverEffect: "swap" }, productCards: { showCarousel: false } });
    expect(write("zoom").productCards.showCarousel).toBe(true);
  });

  it("writes only what was changed, and an emptied setting is gone rather than null", () => {
    const field: Field = { path: "typography.h1.size", label: "Size", type: "slider", min: 1, max: 9 };
    const ctx = makeCtx(config, { kind: "global" });
    const next = writeField(field, ctx, 5);
    expect(next.globalSettings.typography.h1).toEqual({ size: 5 });
    expect(next.sections).toBe(config.sections);
    const back = writeField(field, makeCtx(next, { kind: "global" }), undefined);
    expect(JSON.stringify(back.globalSettings.typography.h1)).toBe("{}");
  });
});

describe("parts of a section", () => {
  it("adds a title to the older grouped header of a section, and can take it out again", () => {
    const blocks = newSection("featured_collections").blocks;
    const { blocks: next, id } = addPart("featured_collections", blocks, "view_all_button");
    expect(next).toHaveLength(1);
    expect(partsOf("featured_collections", next).map((p) => p.block.type)).toEqual(["collection_title", "view_all_button"]);
    expect(partsOf("featured_collections", dropPart(next, id)).map((p) => p.block.type)).toEqual(["collection_title"]);
  });

  it("gives a photo in the header a sensible width", () => {
    const { blocks, id } = addPart("header", [], "image");
    expect(blocks.find((b) => b.id === id)!.settings.widthPercent).toBe(20);
  });
});
