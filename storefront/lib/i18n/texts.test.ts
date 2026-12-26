// @vitest-environment node
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../..");

function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    // landing/ and (marketing) are requital.io's own page, not a shop.
    if (entry.isDirectory()) return /landing|\(marketing\)/.test(entry.name) ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
  });
}
const files = ["app", "components", "lib"].flatMap(sources);
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

// Words a shopper never reads: the developer's own notes, the theme builder's button, and
// the platform's page at the bare address.
const NOT_FOR_SHOPPERS = ["Dev mode, reset link:", "Deselect", "Requital Storefront", "Visit /<your-shop-slug> to browse a shop.", "EN"];

describe("what a shopper reads", () => {
  it("has Arabic for every text", () => {
    // Fails with the list of what is missing. See tools/arabic-texts.js.
    expect(() => execFileSync("node", [join(ROOT, "../tools/arabic-texts.js")], { stdio: "pipe" })).not.toThrow();
  });

  it("goes through t(): no words written straight into a page", () => {
    const raw: string[] = [];
    for (const file of files.filter((f) => f.endsWith(".tsx"))) {
      const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const note = (text: string) => {
        const words = text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&\w+;/g, " ").replace(/\s+/g, " ").trim();
        if (/[A-Za-z]{2}/.test(words) && !NOT_FOR_SHOPPERS.includes(words)) raw.push(`${file}: ${words}`);
      };
      const visit = (node: ts.Node) => {
        if (ts.isJsxText(node)) note(node.text);
        else if (
          ts.isJsxAttribute(node) &&
          node.initializer &&
          ts.isStringLiteral(node.initializer) &&
          /^(aria-label|placeholder|title|alt|label)$/.test(node.name.getText())
        ) {
          note(node.initializer.text);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(raw).toEqual([]);
  });

  // The Arabic texts are large. Only ArabicTexts.tsx, loaded on an Arabic page, and server
  // code may hold them.
  it("never sends the Arabic to an English shopper", () => {
    const wrong = files.filter((file) => {
      const text = read(file);
      if (file === "lib/i18n/ArabicTexts.tsx" || file === "lib/i18n/server.ts") return false;
      if (/from "[^"]*arabic\.generated"/.test(text)) return true;
      return /^\s*["']use client["']/.test(text) && /from "[^"]*(i18n\/server|ArabicTexts)"/.test(text);
    });
    expect(wrong.map((f) => relative(".", f))).toEqual([]);
  });
});
