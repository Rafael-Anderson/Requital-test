import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import postcss from "postcss";
import { describe, expect, it } from "vitest";
import { THEME_COLOR_FIELDS } from "./theme-colors";

// The Requital rebrand (2026-12) changed the ADMIN's colours only. Merchant
// storefronts keep every theme default: this pins the default theme colour
// fields and every custom property the storefront stylesheet declares, as they
// were on main before the rebrand. Changing a storefront default on purpose
// means updating these values in the same PR, never as a side effect.

function declaredCustomProperties(): string {
  const css = readFileSync(join(__dirname, "..", "app", "globals.css"), "utf8");
  const out: string[] = [];
  postcss.parse(css).walkDecls(/^--/, (d) => {
    const parent = d.parent as postcss.Rule | postcss.AtRule;
    const where = parent.type === "rule" ? (parent as postcss.Rule).selector : `@${(parent as postcss.AtRule).name} ${(parent as postcss.AtRule).params}`;
    out.push(`${where} ${d.prop}: ${d.value}`);
  });
  return createHash("sha256").update(out.join("\n")).digest("hex");
}

describe("storefront theme defaults are untouched by admin branding", () => {
  it("keeps the default theme colour fields", () => {
    expect(
      createHash("sha256").update(JSON.stringify(THEME_COLOR_FIELDS)).digest("hex"),
    ).toBe("029dc863e65102d115b36dc20e9bc5e40645152f8b4783bb1afe1cd8a48a91d7");
  });

  it("keeps every CSS custom property the storefront declares", () => {
    expect(declaredCustomProperties()).toBe("1e124c9f603847f0a36fa67264873fba7dc9acd2bf684987f9a61fdc729a3205");
  });
});
