import { describe, expect, it } from "vitest";
import { pageHeadingSectionId } from "./page-heading";
import type { ThemeSection } from "./theme-config-types";

const hero = (id: string, order: number, text: string, visible = true) =>
  ({ id, type: "hero", order, visible, settings: {}, blocks: [{ id: `${id}-h`, type: "heading", order: 0, visible: true, settings: { text } }] }) as unknown as ThemeSection;

describe("pageHeadingSectionId (one <h1> per page)", () => {
  it("is the first visible hero with a heading, in display order", () => {
    expect(pageHeadingSectionId([hero("b", 2, "Second"), hero("a", 1, "First")])).toBe("a");
  });
  it("skips a hidden hero and a hero with an empty heading", () => {
    expect(pageHeadingSectionId([hero("a", 1, "Hi", false), hero("b", 2, "  "), hero("c", 3, "Real")])).toBe("c");
  });
  it("is null when no section has a heading (the page renders a hidden <h1>)", () => {
    expect(pageHeadingSectionId([])).toBeNull();
    expect(pageHeadingSectionId([{ ...hero("a", 1, "x"), type: "rich_text" } as ThemeSection])).toBeNull();
  });
});
