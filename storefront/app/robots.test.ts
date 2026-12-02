// @vitest-environment node
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import robots from "./robots";

// A request that reaches the storefront on no shop's host gets a robots.txt
// that disallows everything, and there is no platform-wide sitemap at all:
// the old app/sitemap.xml listed every published shop.
describe("storefront platform-root robots.txt and sitemap", () => {
  it("disallows everything and names no sitemap", () => {
    expect(robots()).toEqual({ rules: { userAgent: "*", disallow: "/" } });
  });

  it("has no root sitemap route (a request for /sitemap.xml off a shop host is a 404)", () => {
    const app = join(process.cwd(), "app");
    for (const f of ["sitemap.xml", "sitemap.ts", "sitemap.js", "sitemap.tsx"]) {
      expect(existsSync(join(app, f)), f).toBe(false);
    }
  });
});
