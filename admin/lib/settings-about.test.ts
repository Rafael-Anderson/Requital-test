import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { SETTINGS_ABOUT } from "./settings-about";

const APP = path.resolve(__dirname, "../app");

// The landing page, pages that only send you on to another one, and one outlet's own form.
const NO_TEXT = ["/settings", "/settings/business", "/settings/jobs", "/settings/business/payments", "/settings/business/delivery-providers", "/settings/outlets/[outletId]/edit"];

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return pages(full);
    return name === "page.tsx" ? [full] : [];
  });
}

it("every settings and integrations page says what it is for", () => {
  const missing = [...pages(path.join(APP, "settings")), ...pages(path.join(APP, "integrations"))]
    .map((file) => `/${path.relative(APP, path.dirname(file)).split(path.sep).join("/")}`)
    .filter((href) => !SETTINGS_ABOUT[href] && !NO_TEXT.includes(href));
  expect(missing).toEqual([]);
});

it("each one is a line or two in plain words", () => {
  for (const [href, text] of Object.entries(SETTINGS_ABOUT)) {
    expect(text.length, href).toBeLessThanOrEqual(160);
    expect(text, href).toMatch(/\.$/);
    expect(text, href).not.toMatch(/\u2014|webhook|API|credential/i);
  }
});
