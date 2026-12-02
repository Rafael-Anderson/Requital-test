import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import robots from "./robots";

// The admin host (admin.requital.io, and requital.io / www, which Caddy
// redirects here) asks crawlers to stay out and has no sitemap at all.
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );
}

describe("admin robots.txt and sitemap", () => {
  it("disallows everything and names no sitemap", () => {
    expect(robots()).toEqual({ rules: { userAgent: "*", disallow: "/" } });
  });

  it("has no sitemap route anywhere, so /sitemap.xml is a 404", () => {
    // vitest runs from the admin package root.
    const app = join(process.cwd(), "app");
    const sitemapRoutes = files(app)
      .map((f) => relative(app, f))
      .filter((f) => /(^|\/)sitemap/i.test(f));
    expect(sitemapRoutes).toEqual([]);
  });
});
