// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";

// The storefront CSP must allow exactly the hosts tabby-promo.js uses
// (observed in a real browser: script, API call and image on
// checkout.tabby.ai, fonts on cdn.tabby.ai), or the "pay in 4" banner is
// blocked and silently hides itself (the 2026-12-10 bug on Dubai Fresh Flowers).

async function storefrontCsp(): Promise<Map<string, string[]>> {
  const rules = await nextConfig.headers!();
  const page = rules.find((r) => r.source === "/:path((?!api/).*)");
  const value = page?.headers.find((h) => h.key === "Content-Security-Policy")?.value ?? "";
  const directives = new Map<string, string[]>();
  for (const part of value.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name) directives.set(name, sources);
  }
  return directives;
}

describe("storefront CSP and Tabby", () => {
  it("allows tabby-promo.js, its API call, image and fonts", async () => {
    const csp = await storefrontCsp();
    expect(csp.get("script-src")).toContain("https://checkout.tabby.ai");
    expect(csp.get("connect-src")).toContain("https://checkout.tabby.ai");
    expect(csp.get("img-src")).toContain("https://checkout.tabby.ai");
    expect(csp.get("font-src")).toContain("https://cdn.tabby.ai");
  });

  it("allows no other Tabby host and no wildcard", async () => {
    const csp = await storefrontCsp();
    const tabbySources = [...csp.values()].flat().filter((s) => s.includes("tabby"));
    expect(new Set(tabbySources)).toEqual(new Set(["https://checkout.tabby.ai", "https://cdn.tabby.ai"]));
    expect(tabbySources.some((s) => s.includes("*"))).toBe(false);
    // No new frame or script freedom came with it.
    expect(csp.get("default-src")).toEqual(["'self'"]);
    expect(csp.get("object-src")).toEqual(["'none'"]);
  });

  it("is the storefront only: the admin CSP does not allow Tabby", () => {
    const admin = readFileSync(join(process.cwd(), "..", "admin", "next.config.ts"), "utf8");
    expect(admin).not.toMatch(/tabby/i);
  });
});
