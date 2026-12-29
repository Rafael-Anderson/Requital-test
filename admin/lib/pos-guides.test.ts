import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GUIDES, GUIDE_ROLES, guideHtml } from "./pos-guides";

describe("the role guides", () => {
  it.each(GUIDE_ROLES)("%s fits one page: six short steps, each with a picture that is there", (role) => {
    const g = GUIDES[role];
    expect(g.steps).toHaveLength(6);
    expect(g.trouble).toHaveLength(3);
    for (const s of g.steps) {
      expect(s.text.length, s.title).toBeLessThanOrEqual(110);
      expect(existsSync(join(process.cwd(), "public/guides", `${s.picture}.webp`)), s.picture).toBe(true);
    }
    expect(guideHtml(role, "https://x")).toContain("https://x/guides/");
  });
});
