// @vitest-environment node
// Renders the requital.io home page (landing/document.tsx) and checks it.
// public/landing-assets/index.html is the committed output that proxy.ts serves;
// this test fails when it no longer matches the components. Regenerate with:
//   UPDATE_LANDING=1 npx vitest run landing/landing.generate
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderLandingDocument } from "./document";
import { DEMO_URL, SIGNUP_URL, TESTIMONIALS, copy } from "./copy.en";

const OUT = path.join(__dirname, "../public/landing-assets/index.html");
const html = renderLandingDocument();

describe("requital.io landing page", () => {
  it("the committed index.html matches the components", () => {
    if (process.env.UPDATE_LANDING === "1") writeFileSync(OUT, html);
    expect(readFileSync(OUT, "utf8")).toBe(html);
  });

  it("is one document with exactly one h1 naming the category", () => {
    expect(html.startsWith("<!DOCTYPE html><html lang=\"en\"")).toBe(true);
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toContain(`>${copy.hero.h1}</h1>`);
  });

  it("ships no client JavaScript beyond the one-line entrance switch and the JSON-LD block", () => {
    const scripts = html.match(/<script\b[^>]*>[\s\S]*?<\/script>/g) ?? [];
    expect(scripts).toHaveLength(2);
    expect(scripts[0]).toBe('<script>document.documentElement.classList.add("m-enter")</script>');
    expect(scripts[1].startsWith('<script type="application/ld+json">')).toBe(true);
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html).not.toMatch(/\son[a-z]+=/i);
  });

  it("sends the main button to the admin signup and the demo button to email", () => {
    expect(html.split(`href="${SIGNUP_URL}"`).length - 1).toBeGreaterThanOrEqual(3);
    expect(html).toContain(`href="${DEMO_URL.replace(/&/g, "&amp;")}"`);
  });

  it("carries the head tags search engines and link previews read", () => {
    expect(html).toContain('<link rel="canonical" href="https://requital.io/"/>');
    expect(html).toContain('<meta name="robots" content="index, follow"/>');
    expect(html).toContain('property="og:image" content="https://requital.io/landing-assets/og.png"');
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
  });

  it("has Organization, SoftwareApplication and FAQPage structured data matching the FAQ", () => {
    const json = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1];
    const data = JSON.parse(json) as Array<Record<string, unknown>>;
    expect(data.map((d) => d["@type"])).toEqual(["Organization", "SoftwareApplication", "FAQPage"]);
    const faq = data[2].mainEntity as Array<{ name: string }>;
    expect(faq.map((q) => q.name)).toEqual(copy.faq.items.map((i) => i.q));
    // No rating, review or price is claimed anywhere (docs/landing/facts.md).
    expect(json).not.toMatch(/"(aggregateRating|review|offers|price)"\s*:/);
  });

  it("keeps the testimonials slot hidden while there are no real quotes", () => {
    expect(TESTIMONIALS).toHaveLength(0);
    expect(html).not.toContain("data-testimonials");
  });

  it("uses no em dash in the copy (CLAUDE.md) and no placeholder text", () => {
    const text = html.replace(/<style[\s\S]*?<\/style>/, "");
    expect(text).not.toContain("—");
    expect(text).not.toMatch(/lorem|TODO|\[NEED\]/i);
  });

  it("loads no third-party resource", () => {
    const urls = [...html.matchAll(/(?:src|href|srcSet)="([^"]+)"/g)].map((m) => m[1]);
    const external = urls.filter((u) => /^https?:/.test(u) && !/^https:\/\/(admin\.)?requital\.io\//.test(u));
    expect(external).toEqual([]);
  });
});
