import { readdirSync } from "node:fs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fallbackCandidate, ROUTE_SEGMENTS } from "./old-url-fallback";

describe("fallbackCandidate", () => {
  it("takes the last segment of an old multi-segment path", () => {
    expect(fallbackCandidate("/custom-cakes/wedding-anniversary-cakes/gold-leaf-cake")).toBe("gold-leaf-cake");
    expect(fallbackCandidate("/Old/Gold-Leaf-Cake")).toBe("gold-leaf-cake");
  });

  it.each(["/", "/gold-leaf-cake", "/products/a/b", "/collections/a/b", "/brands/1/x", "/old/cake.html", "/old/a%20b", "/wp-admin/x", "/old/.env", "/a//b", "/old/%zz"])(
    "refuses %s",
    (p) => expect(fallbackCandidate(p)).toBeNull(),
  );

  it("covers every top-level route of the shop tree", () => {
    const dir = join(__dirname, "..", "app", "[shop]");
    const routes = readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("[") && !d.name.startsWith("("))
      .map((d) => d.name);
    for (const r of routes) expect(ROUTE_SEGMENTS.has(r), r).toBe(true);
  });

  it("mirrors the backend's STOREFRONT_ROUTE_SEGMENTS", () => {
    const src = readFileSync(join(__dirname, "..", "..", "backend", "src", "url-redirects", "redirect-rules.ts"), "utf8");
    const block = (name: string) => {
      const start = src.indexOf(`export const ${name}`);
      return [...src.slice(start, src.indexOf("]);", start)).matchAll(/'([^']+)'/g)].map((m) => m[1]);
    };
    const backend = new Set([...block("RESERVED_FROM_SEGMENTS"), ...block("STOREFRONT_ROUTE_SEGMENTS")]);
    expect([...ROUTE_SEGMENTS].sort()).toEqual([...backend].sort());
  });
});
