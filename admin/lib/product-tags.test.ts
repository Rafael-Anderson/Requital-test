import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { addTagTo, MAX_TAGS_PER_PRODUCT } from "./product-tags";
import { slugifyText } from "./slugify";

describe("addTagTo", () => {
  it("dedupes case-insensitively and trims", () => {
    expect(addTagTo(["Roses"], "  roses ").tags).toEqual(["Roses"]);
    expect(addTagTo(["Roses"], "Gift   box").tags).toEqual(["Roses", "Gift box"]);
    expect(addTagTo([], "   ").tags).toEqual([]);
  });
  it("refuses past the limits with a message", () => {
    const full = Array.from({ length: MAX_TAGS_PER_PRODUCT }, (_, i) => `t${i}`);
    expect(addTagTo(full, "one more").error).toMatch(/at most 50 tags/);
    expect(addTagTo([], "x".repeat(192)).error).toMatch(/at most 191 characters/);
  });
});

describe("mirrors of the backend", () => {
  const backend = (p: string) => readFileSync(join(process.cwd(), "..", "backend", "src", p), "utf8");
  it("slugify table matches backend/src/common/slugify.ts", () => {
    const strip = (s: string) => s.replace(/^\/\/.*$/gm, "").trim();
    expect(strip(readFileSync(join(process.cwd(), "lib", "slugify.ts"), "utf8"))).toBe(strip(backend("common/slugify.ts")));
    expect(slugifyText("ورد أحمر")).toBe("wrd-ahmr");
  });
  it("tag limits match backend/src/products/product-tags.ts", () => {
    const src = backend("products/product-tags.ts");
    expect(src).toContain("MAX_TAGS_PER_PRODUCT = 50");
    expect(src).toContain("MAX_TAG_LENGTH = 191");
  });
});
