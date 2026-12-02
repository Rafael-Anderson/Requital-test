// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backendPathFor, serveSeoFile } from "./seo-files";
import { isSeoFilePath, pathModeSitemapPath, shopTreePath } from "./seo-paths";

let calls: { url: string; inm: string | null }[];
let answer: () => Response;

beforeEach(() => {
  calls = [];
  answer = () =>
    new Response("<?xml version=\"1.0\"?><urlset/>", {
      status: 200,
      headers: { ETag: '"abc"', "Cache-Control": "public, max-age=300" },
    });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), inm: new Headers(init?.headers).get("if-none-match") });
      return answer();
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const req = (h: Record<string, string> = {}) => new Request("https://acme.requital.io/sitemap.xml", { headers: h });

describe("serveSeoFile", () => {
  it("relays a sitemap as application/xml with its ETag", async () => {
    const res = await serveSeoFile(req(), "acme", { kind: "sitemap", file: "index" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    expect(res.headers.get("etag")).toBe('"abc"');
    expect(await res.text()).toContain("<urlset");
    expect(calls[0].url).toMatch(/\/public\/acme\/sitemap\/index$/);
  });

  it("forwards If-None-Match and passes a 304 through with no body", async () => {
    answer = () => new Response(null, { status: 304, headers: { ETag: '"abc"' } });
    const res = await serveSeoFile(req({ "if-none-match": '"abc"' }), "acme", { kind: "sitemap", file: "pages" });
    expect(calls[0].inm).toBe('"abc"');
    expect(res.status).toBe(304);
  });

  it("serves robots.txt as text/plain", async () => {
    answer = () => new Response("User-agent: *\n", { status: 200 });
    const res = await serveSeoFile(req(), "acme", { kind: "robots" });
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(calls[0].url).toMatch(/\/public\/acme\/robots$/);
  });

  it("answers 404 for an unknown file name without asking the backend", async () => {
    const res = await serveSeoFile(req(), "acme", { kind: "sitemap", file: "../secrets" });
    expect(res.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it("relays a backend 404 (unpublished, suspended, no such file)", async () => {
    answer = () => new Response("{}", { status: 404 });
    expect((await serveSeoFile(req(), "acme", { kind: "sitemap", file: "products-9" })).status).toBe(404);
  });

  it("answers 503, never 404, when the backend cannot be reached or fails", async () => {
    answer = () => {
      throw new Error("ECONNREFUSED");
    };
    const down = await serveSeoFile(req(), "acme", { kind: "sitemap", file: "index" });
    expect(down.status).toBe(503);
    answer = () => new Response("x", { status: 500 });
    expect((await serveSeoFile(req(), "acme", { kind: "sitemap", file: "index" })).status).toBe(503);
  });

  it("encodes the shop slug into the backend path", () => {
    expect(backendPathFor("a/b", { kind: "robots" })).toBe("/public/a%2Fb/robots");
  });
});

describe("seo paths", () => {
  it("recognises the crawler files", () => {
    for (const p of ["/robots.txt", "/sitemap.xml", "/sitemap-pages.xml", "/sitemap-collections.xml", "/sitemap-products-12.xml"]) {
      expect(isSeoFilePath(p)).toBe(true);
    }
    for (const p of ["/", "/products/x", "/sitemap-foo.xml", "/sitemap-products.xml", "/a/robots.txt"]) {
      expect(isSeoFilePath(p)).toBe(false);
    }
  });

  it("maps child sitemaps into the shop tree", () => {
    expect(shopTreePath("/sitemap-products-2.xml")).toBe("/sitemaps/products-2.xml");
    expect(shopTreePath("/sitemap.xml")).toBe("/sitemap.xml");
    expect(shopTreePath("/products/x")).toBe("/products/x");
    expect(pathModeSitemapPath("/acme/sitemap-pages.xml")).toBe("/acme/sitemaps/pages.xml");
    expect(pathModeSitemapPath("/acme/products/x")).toBeNull();
  });
});
