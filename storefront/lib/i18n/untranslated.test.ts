import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

// tools/arabic-texts.js proves that every text passed to t() has Arabic. This finds the other
// mistake: a text written straight into the page, which no language setting can reach.
const ROOT = join(__dirname, "../..");

// Never read by a shopper: the theme editor's own words and hints, and a developer's note.
const NOT_SHOPPER = [
  /^components\/PreviewInteraction\.tsx$/,
  /^components\/theme-sections\/SectionWrapper\.tsx: Drag to reorder section$/,
  /^app\/\[shop\]\/account\/forgot-password\/page\.tsx: Dev mode, reset link:$/,
  // The language switch names the other language in that language.
  /^components\/theme-sections\/ThemeDrivenHeader\.tsx: EN$/,
  /^components\/guest\/KioskPage\.tsx: English$/,
];
const CSS = /\b\d+(px|vw|vh)\b|^\(prefers-|translate3d|serif$|^\[class/;

// What a section shows the owner in the theme editor while it is still empty.
const isOwnerHint = (n: ts.Node, file: ts.SourceFile) => ts.isJsxSelfClosingElement(n) && n.tagName.getText(file) === "PreviewEmpty";

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "landing" ? [] : sources(p);
    return p.endsWith(".tsx") && !p.endsWith(".test.tsx") ? [p] : [];
  });
}

export function bareTexts(name: string, code: string): string[] {
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const spoken = (n: ts.Node): boolean => {
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isCallExpression(p) || ts.isNewExpression(p)) return true; // t("..."), msg("..."), an Error only a log sees
      if (ts.isJsxAttribute(p) && isOwnerHint(p.parent.parent, file)) return true;
      if (ts.isJsxAttribute(p)) return !/^(aria-label|placeholder|title|alt|label|description|heading)$/.test(p.name.getText(file));
      if (ts.isJsxElement(p) || ts.isJsxFragment(p)) return false;
      if (ts.isBinaryExpression(p) && /^[=!]==?$/.test(p.operatorToken.getText(file))) return true;
      if (ts.isJsxSelfClosingElement(p) || ts.isStatement(p) || ts.isObjectLiteralExpression(p)) return true;
      if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InKeyword) return true;
    }
    return true;
  };
  const visit = (n: ts.Node) => {
    const text = ts.isJsxText(n) || ts.isStringLiteral(n) || ts.isTemplateLiteralToken(n) ? n.text.replace(/\s+/g, " ").trim() : "";
    if (/[A-Za-z]{2}/.test(text) && !CSS.test(text)) {
      if (ts.isJsxText(n) || !spoken(n)) found.push(text);
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
  return found;
}

it("writes no shopper text straight into a page", () => {
  const left = [join(ROOT, "app/[shop]"), join(ROOT, "components")]
    .flatMap(sources)
    .flatMap((p) => {
      const name = relative(ROOT, p).replaceAll("\\", "/");
      return bareTexts(name, readFileSync(p, "utf8")).map((text) => `${name}: ${text}`);
    })
    .filter((line) => !NOT_SHOPPER.some((r) => r.test(line) || r.test(line.split(": ")[0])));
  expect(left).toEqual([]);
});

it("sees a text in a label, in a choice and between tags", () => {
  const page = `const A = () => <p title="Hello you">Bare {open ? "" : " (closed)"}{t("Fine")}<Img kind="hero" alt={x ? "A photo" : ""} /></p>;`;
  expect(bareTexts("a.tsx", page)).toEqual(["Hello you", "Bare", "(closed)", "A photo"]);
});
