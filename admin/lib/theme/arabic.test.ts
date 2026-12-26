import { describe, expect, it } from "vitest";
import type { ThemeConfig } from "@/lib/types";
import { isMissing, needsArabic, themeTexts, writeArabic } from "./arabic";
import { THEME_TEXTS } from "./arabic-starter.generated";
import { ANNOUNCEMENT_FIELDS, ANNOUNCEMENT_ID, BLOCK_FIELDS, blockFields, makeCtx, sectionFields, writeField } from "./schema";
import { newSection, SECTION_CATALOGUE } from "./sections";

const block = (id: string, type: string, settings: object, more: object = {}) => ({ id, type, visible: true, order: 0, settings, ...more });
const config = {
  globalSettings: { typography: { h1: {} }, colorSchemes: [], productCards: {}, prices: {}, badges: { saleLabel: "Sale", newLabel: "50%" } },
  header: { settings: { announcementBar: { enabled: true, messages: ["Free gift card", "Open on Friday"] } }, blocks: [] },
  footer: { settings: {}, blocks: [block("f1", "footer_column", { title: "Help", links: [{ label: "Track an order", url: "/track" }] })] },
  sections: [
    { id: "hero", type: "hero", visible: true, order: 0, settings: { bannerImages: [{ url: "/a.jpg", alt: "Red roses" }] }, blocks: [block("h1", "heading", { text: "<b>Roses</b> today" })] },
    { id: "gone", type: "rich_text", visible: false, order: 1, settings: {}, blocks: [block("x", "text", { text: "Hidden words" })] },
  ],
} as unknown as ThemeConfig;

const find = (c: ThemeConfig, en: string) => themeTexts(c).find((t) => t.en === en)!;

describe("the texts of a theme", () => {
  it("lists what shoppers can see, and leaves out hidden parts and texts that need no Arabic", () => {
    expect(themeTexts(config).map((t) => t.en)).toEqual(["Free gift card", "Open on Friday", "Red roses", "<b>Roses</b> today", "Help", "Track an order", "Sale"]);
  });

  it("keeps the Arabic beside the English it belongs to and leaves the English alone", () => {
    let c = config;
    for (const [en, ar] of [["Open on Friday", "مفتوح الجمعة"], ["Red roses", "ورد أحمر"], ["<b>Roses</b> today", "ورد"], ["Track an order", "تتبّع"], ["Sale", "خصم"]]) c = writeArabic(c, find(c, en), ar);
    expect(c.header.settings.announcementBar).toMatchObject({ messages: ["Free gift card", "Open on Friday"], ar: { messages: ["", "مفتوح الجمعة"] } });
    expect(c.sections[0].settings.bannerImages).toEqual([{ url: "/a.jpg", alt: "Red roses", ar: { alt: "ورد أحمر" } }]);
    expect(c.sections[0].blocks[0].settings).toEqual({ text: "<b>Roses</b> today", ar: { text: "ورد" } });
    expect(c.footer.blocks[0].settings.links).toEqual([{ label: "Track an order", url: "/track", ar: { label: "تتبّع" } }]);
    expect(c.globalSettings.badges).toMatchObject({ saleLabel: "Sale", ar: { saleLabel: "خصم" } });
    expect(find(c, "Track an order").ar).toBe("تتبّع");
    expect(find(writeArabic(c, find(c, "Red roses"), "<p></p>"), "Red roses").ar).toBe("");
  });

  it("counts a text our template came with as done", () => {
    const [ours] = Object.keys(THEME_TEXTS).filter(needsArabic);
    const c = { ...config, sections: [{ ...config.sections[0], blocks: [block("h1", "heading", { text: ours })] }] } as unknown as ThemeConfig;
    expect(isMissing(find(c, ours))).toBe(false);
    expect(isMissing(find(config, "Help"))).toBe(!("Help" in THEME_TEXTS));
  });

  it("moves and deletes the Arabic of a message together with the message", () => {
    const messages = ANNOUNCEMENT_FIELDS.find((f) => f.type === "messages")!;
    const c = writeArabic(writeArabic(config, find(config, "Free gift card"), "أ"), { ...find(config, "Open on Friday") }, "ب");
    const both = writeArabic(c, find(c, "Open on Friday"), "ب");
    const ctx = () => makeCtx(both, { kind: "header" });
    const arabic = (x: ThemeConfig) => (x.header.settings.announcementBar as { ar: { messages: string[] } }).ar.messages;
    expect(arabic(writeField(messages, ctx(), ["Open on Friday", "Free gift card"]))).toEqual(["ب", "أ"]);
    expect(arabic(writeField(messages, ctx(), ["Open on Friday"]))).toEqual(["ب"]);
    expect(arabic(writeField(messages, ctx(), ["Free gift card!", "Open on Friday"]))).toEqual(["أ", "ب"]);
    expect(arabic(writeField(messages, ctx(), ["Free gift card", "Open on Friday", "New"]))).toEqual(["أ", "ب", ""]);
    expect(find(both, "Free gift card").node).toBe(ANNOUNCEMENT_ID);
  });

  it("finds every kind of text field the builder has", () => {
    const known = ["text", "rich", "richBlock", "html", "slides", "links", "tabs", "floatingButtons", "messages"];
    const typed = /word|title|label|text|message/i;
    const all = [...SECTION_CATALOGUE.flatMap((s) => sectionFields(s.type)), ...Object.keys(BLOCK_FIELDS).flatMap((t) => blockFields(t, "x"))];
    const lists = all.filter((f) => ["slides", "links", "tabs", "floatingButtons", "messages"].includes(f.type));
    expect(lists.length).toBeGreaterThan(2);
    // A new field type that holds words must be added to lib/theme/arabic.ts.
    const others = new Set(all.filter((f) => !known.includes(f.type) && typed.test(f.path)).map((f) => f.type));
    for (const type of others) expect(["toggle", "choice", "select", "slider", "color", "scheme"], type).toContain(type);
  });

  it("starts a new section in words we have Arabic for, or in words that tell the owner what to write", () => {
    const TO_REPLACE = /^(<p>)?(Say what|Tell people|Write )/;
    const missing = SECTION_CATALOGUE.flatMap((s) => {
      const c = { ...config, header: { settings: {}, blocks: [] }, footer: { settings: {}, blocks: [] }, sections: [{ ...newSection(s.type), id: "n" }] } as unknown as ThemeConfig;
      return themeTexts(c).filter((t) => t.node !== "badges" && isMissing(t) && !TO_REPLACE.test(t.en)).map((t) => `${s.type}: ${t.en}`);
    });
    expect(missing).toEqual([]);
  });
});
