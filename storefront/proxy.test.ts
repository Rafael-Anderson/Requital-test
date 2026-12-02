// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// proxy.ts keeps module-level caches, so every test imports a fresh copy.
async function load() {
  vi.resetModules();
  return (await import("./proxy")).proxy;
}

function req(path = "/", host = "acme.requital.io") {
  return new NextRequest(`https://${host}${path}`, { headers: { host } });
}

type Answer = { status: number; body?: unknown; headers?: Record<string, string> } | "throw";
let answer: Answer;
let resolveCalls: number;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  answer = { status: 200, body: { subdomain: "acme" } };
  resolveCalls = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (!String(url).includes("/domains/resolve")) return new Response(null, { status: 404 });
      resolveCalls += 1;
      if (answer === "throw") throw new Error("ECONNREFUSED");
      return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
        status: answer.status,
        headers: answer.headers,
      });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const rewriteOf = (res: Response) => res.headers.get("x-middleware-rewrite") ?? "";

describe("proxy host resolution", () => {
  it("rewrites a resolved host onto the shop tree", async () => {
    const proxy = await load();
    expect(rewriteOf(await proxy(req("/")))).toContain("/acme/");
  });

  it("answers a real 404 for a host the backend says is unknown", async () => {
    const proxy = await load();
    answer = { status: 404 };
    const res = await proxy(req());
    expect(res.status).toBe(404);
    expect(rewriteOf(res)).toContain("/store-not-found");
  });

  it.each([
    ["429 throttled", { status: 429, headers: { "Retry-After": "7" } } as Answer, "7"],
    ["503 backend down", { status: 503 } as Answer, "5"],
    ["500 backend error", { status: 500 } as Answer, "5"],
    ["network error", "throw" as Answer, "5"],
  ])("never turns %s into a 404 (no known-good entry): 503 + Retry-After + no-store", async (_n, a, retry) => {
    const proxy = await load();
    answer = a;
    const res = await proxy(req());
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe(retry);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(rewriteOf(res)).not.toContain("store-not-found");
  });

  it("serves the last known good subdomain when the backend throttles or fails", async () => {
    const proxy = await load();
    await proxy(req());
    vi.setSystemTime(Date.now() + 60_000); // past the 30s positive cache
    for (const a of [{ status: 429 }, { status: 503 }, "throw"] as Answer[]) {
      answer = a;
      expect(rewriteOf(await proxy(req()))).toContain("/acme/");
    }
  });

  it("does not serve a stale entry for a host the backend now says is unknown", async () => {
    const proxy = await load();
    await proxy(req());
    vi.setSystemTime(Date.now() + 60_000);
    answer = { status: 404 };
    expect((await proxy(req())).status).toBe(404);
    answer = { status: 503 };
    expect((await proxy(req())).status).toBe(503); // the stale entry was dropped by the 404
  });

  it("stops serving a stale entry after the grace period", async () => {
    const proxy = await load();
    await proxy(req());
    vi.setSystemTime(Date.now() + 6 * 60_000);
    answer = { status: 503 };
    expect((await proxy(req())).status).toBe(503);
  });

  it("caches a positive answer for 30s and coalesces concurrent cold lookups", async () => {
    const proxy = await load();
    await Promise.all([proxy(req()), proxy(req()), proxy(req())]);
    expect(resolveCalls).toBe(1);
    await proxy(req());
    expect(resolveCalls).toBe(1);
    vi.setSystemTime(Date.now() + 31_000);
    await proxy(req());
    expect(resolveCalls).toBe(2);
  });

  it("treats a backend 400 (malformed host) as an unknown host, not an outage", async () => {
    const proxy = await load();
    answer = { status: 400 };
    expect((await proxy(req())).status).toBe(404);
  });

  it("shares one cache entry between host spellings (case, trailing dot)", async () => {
    const proxy = await load();
    await proxy(req("/", "acme.requital.io"));
    await proxy(req("/", "ACME.requital.io"));
    await proxy(req("/", "acme.requital.io."));
    expect(resolveCalls).toBe(1);
  });

  it("treats a 200 with an unreadable body as unavailable, not as an unknown host", async () => {
    const proxy = await load();
    answer = { status: 200, body: undefined };
    expect((await proxy(req())).status).toBe(503);
  });
});

describe("proxy crawler files (robots.txt, sitemaps)", () => {
  it("rewrites /robots.txt and /sitemap.xml on a shop host into that shop's own tree", async () => {
    const proxy = await load();
    expect(rewriteOf(await proxy(req("/robots.txt")))).toMatch(/\/acme\/robots\.txt$/);
    expect(rewriteOf(await proxy(req("/sitemap.xml")))).toMatch(/\/acme\/sitemap\.xml$/);
  });

  it("maps /sitemap-<name>.xml to /<shop>/sitemaps/<name>.xml", async () => {
    const proxy = await load();
    expect(rewriteOf(await proxy(req("/sitemap-pages.xml")))).toMatch(/\/acme\/sitemaps\/pages\.xml$/);
    expect(rewriteOf(await proxy(req("/sitemap-products-2.xml")))).toMatch(/\/acme\/sitemaps\/products-2\.xml$/);
    expect(rewriteOf(await proxy(req("/sitemap-other.xml")))).toMatch(/\/acme\/sitemap-other\.xml$/);
  });

  it("never asks the redirect map about a crawler file", async () => {
    const proxy = await load();
    await proxy(req("/robots.txt"));
    await proxy(req("/sitemap-products-1.xml"));
    const calls = (fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]));
    expect(calls.some((u) => u.includes("/redirects/"))).toBe(false);
  });

  it("maps path-mode /<shop>/sitemap-<name>.xml on a local host", async () => {
    const proxy = await load();
    const res = await proxy(req("/acme/sitemap-collections.xml", "localhost:3002"));
    expect(rewriteOf(res)).toMatch(/\/acme\/sitemaps\/collections\.xml$/);
  });

  it("no longer excludes robots.txt and sitemap.xml from the matcher", async () => {
    vi.resetModules();
    const { config } = await import("./proxy");
    const re = new RegExp(`^${config.matcher[0]}$`);
    expect(re.test("/robots.txt")).toBe(true);
    expect(re.test("/sitemap.xml")).toBe(true);
    expect(re.test("/_next/static/x.js")).toBe(false);
  });
});

describe("crawler files by host type", () => {
  // The backend's /domains/resolve answers 404 for every host that is not a
  // shop's own: the platform root and www (no shop "www"), admin and api, an
  // unknown subdomain and an unverified custom domain. Those must get a 404,
  // never another shop's or a platform file.
  for (const host of [
    "requital.io",
    "www.requital.io",
    "admin.requital.io",
    "api.requital.io",
    "nosuchshop.requital.io",
    "unverified-claim.example.com",
  ]) {
    it(`${host}: /sitemap.xml, /sitemap-products-1.xml and /robots.txt are a 404`, async () => {
      answer = { status: 404 };
      const proxy = await load();
      for (const path of ["/sitemap.xml", "/sitemap-products-1.xml", "/robots.txt"]) {
        const res = await proxy(req(path, host));
        expect(res.status).toBe(404);
        expect(rewriteOf(res)).toMatch(/\/store-not-found$/);
      }
    });
  }

  it("a verified custom domain gets the shop's own files", async () => {
    answer = { status: 200, body: { subdomain: "dff" } };
    const proxy = await load();
    expect(rewriteOf(await proxy(req("/sitemap.xml", "dubaifreshflowers.com")))).toMatch(/\/dff\/sitemap\.xml$/);
    expect(rewriteOf(await proxy(req("/robots.txt", "dubaifreshflowers.com")))).toMatch(/\/dff\/robots\.txt$/);
  });

  it("a shop subdomain gets that shop's own files and no other slug", async () => {
    const proxy = await load();
    const r = rewriteOf(await proxy(req("/sitemap-pages.xml", "acme.requital.io")));
    expect(r).toMatch(/\/acme\/sitemaps\/pages\.xml$/);
    expect(r).not.toMatch(/\/dff\//);
  });
});
