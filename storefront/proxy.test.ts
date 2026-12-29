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

  it("rewrites the Google Merchant Center feed into the shop's tree, keeping the token", async () => {
    const proxy = await load();
    expect(rewriteOf(await proxy(req("/feeds/google-merchant.xml?token=abc")))).toMatch(
      /\/acme\/feeds\/google-merchant\.xml\?token=abc$/,
    );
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

  it("rewrites /favicon.ico on a shop host into that shop's own tree, never to the redirect map", async () => {
    const proxy = await load();
    expect(rewriteOf(await proxy(req("/favicon.ico")))).toMatch(/\/acme\/favicon\.ico$/);
    const calls = (fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]));
    expect(calls.some((u) => u.includes("/redirects/"))).toBe(false);
  });

  it("no longer excludes robots.txt, sitemap.xml and favicon.ico from the matcher", async () => {
    vi.resetModules();
    const { config } = await import("./proxy");
    const re = new RegExp(`^${config.matcher[0]}$`);
    expect(re.test("/robots.txt")).toBe(true);
    expect(re.test("/sitemap.xml")).toBe(true);
    expect(re.test("/favicon.ico")).toBe(true);
    expect(re.test("/_next/static/x.js")).toBe(false);
  });
});

describe("crawler files by host type", () => {
  // The backend's /domains/resolve answers 404 for every host that is not a
  // shop's own: admin and api (requital.io and www are the landing page, tested
  // in "requital.io landing page" below), an
  // unknown subdomain and an unverified custom domain. Those must get a 404,
  // never another shop's or a platform file.
  for (const host of [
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

// One host per shop and one hop per old URL (Search Console: "Page with
// redirect", "Not found (404)", "Duplicate, Google chose different canonical").
describe("proxy canonical host and old-platform URLs", () => {
  const CUSTOM = "dubaifreshflowers.com";
  const SUB = "dff.requital.io";
  beforeEach(() => {
    answer = { status: 200, body: { subdomain: "dff", canonicalHost: CUSTOM } };
  });
  const loc = (res: Response) => res.headers.get("location");

  it.each([
    ["subdomain home", SUB, "/", `https://${CUSTOM}/`],
    ["subdomain product", SUB, "/products/rose?utm_source=ig", `https://${CUSTOM}/products/rose?utm_source=ig`],
    ["subdomain robots.txt", SUB, "/robots.txt", `https://${CUSTOM}/robots.txt`],
    ["www twin", `www.${CUSTOM}`, "/collections/roses", `https://${CUSTOM}/collections/roses`],
  ])("%s: one 301 to the same path on the custom domain", async (_n, host, path, to) => {
    const proxy = await load();
    const res = await proxy(req(path, host));
    expect(res.status).toBe(301);
    expect(loc(res)).toBe(to);
  });

  it("the canonical host itself is served, not redirected", async () => {
    const proxy = await load();
    const res = await proxy(req("/products/rose", CUSTOM));
    expect(res.status).not.toBe(301);
    expect(rewriteOf(res)).toContain("/dff/products/rose");
  });

  it.each([
    ["collection-scoped product", "/collections/al-best-sellers/products/rose", "/products/rose"],
    ["Shopify ?variant= (other params kept)", "/products/rose?variant=123&utm_source=x", "/products/rose?utm_source=x"],
    ["trailing slash", "/products/rose/", "/products/rose"],
    ["letter case and trailing slash together", "/Products/Rose-Bouquet/", "/products/rose-bouquet"],
    ["tag-filtered collection", "/collections/roses/red", "/collections/roses"],
    ["Shopify policy handle", "/policies/privacy-policy", "/policies/privacy"],
    ["Shopify sub-sitemap", "/sitemap_products_1.xml", "/sitemap.xml"],
  ])("%s: one 301 to the Requital page on the canonical host", async (_n, from, to) => {
    const proxy = await load();
    // Asked on the SUBDOMAIN: both fixes (path and host) still take one hop.
    const res = await proxy(req(from, SUB));
    expect(res.status).toBe(301);
    expect(loc(res)).toBe(`https://${CUSTOM}${to}`);
  });

  it.each([
    "/pages/contact",
    "/blogs/news/spring",
    "/products/rose.json",
    "/collections/roses.atom",
    "/search?q=rose",
    "/cart/add",
    "/checkouts/abc",
    "/12345/checkouts/abc",
    "/collections/vendors?q=x",
  ])("%s: 410 Gone (no Requital equivalent), never a redirect to home", async (path) => {
    const proxy = await load();
    const res = await proxy(req(path, CUSTOM));
    expect(res.status).toBe(410);
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(loc(res)).toBeNull();
  });

  it("never touches case-sensitive token paths", async () => {
    const proxy = await load();
    const token = "A1B2C3D4E5F60718293A4B5C6D7E8F90";
    for (const path of [`/orders/${token}`, `/pay/${token}`, `/quote/${token}`, `/company-invoice/${token}`, `/cart/recover?token=AbC`]) {
      const res = await proxy(req(path, CUSTOM));
      expect(res.status).not.toBe(301);
      expect(rewriteOf(res)).toContain(`/dff${path.split("?")[0]}`);
    }
  });

  it("an older backend that sends no canonicalHost redirects nothing by host", async () => {
    answer = { status: 200, body: { subdomain: "dff" } };
    const proxy = await load();
    const res = await proxy(req("/products/rose", SUB));
    expect(res.status).not.toBe(301);
  });

  it("only reads are redirected", async () => {
    const proxy = await load();
    const res = await proxy(new NextRequest(`https://${SUB}/products/rose/`, { method: "POST", headers: { host: SUB } }));
    expect(res.status).not.toBe(301);
  });
});

describe("proxy: auto-redirect old URLs", () => {
  let fallbackCalls: string[];
  beforeEach(() => {
    fallbackCalls = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const u = String(url);
        if (u.includes("/domains/resolve")) {
          return new Response(JSON.stringify({ subdomain: "acme", canonicalHost: "acme.example" }), { status: 200 });
        }
        if (u.includes("/redirects/fallback")) {
          fallbackCalls.push(decodeURIComponent(u.split("path=")[1] ?? ""));
          if (u.includes("gold-leaf-cake")) {
            return new Response(JSON.stringify({ to: "/products/gold-leaf-cake", status: 301 }), { status: 200 });
          }
          if (u.includes("evil")) {
            return new Response(JSON.stringify({ to: "https://evil.example/x", status: 301 }), { status: 200 });
          }
          return new Response(null, { status: 404 });
        }
        return new Response(null, { status: 404 });
      }),
    );
  });

  it("301s an old path to the matching product on the canonical host, query kept", async () => {
    const proxy = await load();
    const res = await proxy(
      req("/custom-cakes/wedding-anniversary-cakes/gold-leaf-cake?utm_source=x", "acme.example"),
    );
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://acme.example/products/gold-leaf-cake?utm_source=x");
  });

  it("takes one hop from a non-canonical host", async () => {
    const proxy = await load();
    const res = await proxy(req("/old/gold-leaf-cake", "acme.requital.io"));
    expect(res.headers.get("location")).toBe("https://acme.example/products/gold-leaf-cake");
  });

  it("falls through to the page tree (and its 404) when the backend finds nothing", async () => {
    const proxy = await load();
    const res = await proxy(req("/old/unknown-thing", "acme.example"));
    expect(res.status).toBe(200);
    expect(rewriteOf(res)).toContain("/acme/old/unknown-thing");
  });

  it("never follows a target that is not a same-shop product or collection path", async () => {
    const proxy = await load();
    const res = await proxy(req("/old/evil", "acme.example"));
    expect(res.headers.get("location")).toBeNull();
  });

  it("never asks for real routes, single segments, files or scanner paths", async () => {
    const proxy = await load();
    for (const p of ["/products/x/y", "/collections/a/b", "/gold-leaf-cake", "/old/cake.html", "/wp-admin/x", "/account/orders"]) {
      await proxy(req(p, "acme.example"));
    }
    expect(fallbackCalls).toEqual([]);
  });

  it("caches the answer per shop and path", async () => {
    const proxy = await load();
    await proxy(req("/old/unknown-thing", "acme.example"));
    await proxy(req("/old/unknown-thing", "acme.example"));
    expect(fallbackCalls).toHaveLength(1);
  });
});

describe("requital.io landing page", () => {
  it("serves the landing page on the bare host without asking the backend", async () => {
    const proxy = await load();
    const res = await proxy(req("/", "requital.io"));
    expect(rewriteOf(res)).toMatch(/\/landing-assets\/index\.html$/);
    expect(resolveCalls).toBe(0);
  });

  it("serves its own robots.txt, sitemap.xml and favicon", async () => {
    const proxy = await load();
    expect(rewriteOf(await proxy(req("/robots.txt", "requital.io")))).toMatch(/\/requital\.io\/robots\.txt$/);
    expect(rewriteOf(await proxy(req("/sitemap.xml", "requital.io")))).toMatch(/\/requital\.io\/sitemap\.xml$/);
    expect(rewriteOf(await proxy(req("/favicon.ico", "requital.io")))).toMatch(/\/landing-assets\/favicon\.ico$/);
    expect(resolveCalls).toBe(0);
  });

  it("moves www to the bare host in one hop, path and query kept", async () => {
    const proxy = await load();
    const res = await proxy(req("/?utm_source=x", "www.requital.io"));
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://requital.io/?utm_source=x");
  });

  it("keeps every other requital.io path going to the admin, as Caddy did", async () => {
    const proxy = await load();
    const res = await proxy(req("/login?next=%2Forders", "requital.io"));
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://admin.requital.io/login?next=%2Forders");
  });

  it("never exposes the internal folder as a second home page address", async () => {
    const proxy = await load();
    const res = await proxy(req("/requital.io", "requital.io"));
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://requital.io/");
  });

  it.each([
    ["a shop subdomain", "acme.requital.io", { status: 200, body: { subdomain: "acme" } }],
    ["a verified custom domain", "dubaifreshflowers.com", { status: 200, body: { subdomain: "dff" } }],
  ])("%s still renders the shop, never the landing page", async (_label, host, a) => {
    answer = a as Answer;
    const proxy = await load();
    for (const path of ["/", "/robots.txt", "/sitemap.xml"]) {
      const rewritten = rewriteOf(await proxy(req(path, host)));
      expect(rewritten).not.toContain("landing-assets");
      expect(rewritten).not.toContain("/requital.io/");
      expect(rewritten).toContain(`/${(a.body as { subdomain: string }).subdomain}`);
    }
  });

  it("path mode on localhost is untouched: a shop path is served as it is, never the landing page", async () => {
    const proxy = await load();
    for (const path of ["/", "/acme", "/acme/products/rose"]) {
      const res = await proxy(req(path, "localhost:3002"));
      expect(rewriteOf(res)).toBe("");
      expect(res.headers.get("location")).toBeNull();
    }
    expect(resolveCalls).toBe(0);
  });

  it("a host that only contains requital.io is not the platform host", async () => {
    answer = { status: 404 };
    const proxy = await load();
    for (const host of ["requital.io.evil.example", "notrequital.io", "shop-requital.io"]) {
      const res = await proxy(req("/", host));
      expect(rewriteOf(res)).not.toContain("landing-assets");
    }
  });
});

describe("Arabic pages", () => {
  const on = (first = false) => {
    answer = { status: 200, body: { subdomain: "acme", canonicalHost: "acme.requital.io", arabic: { first } } };
  };

  it("are the same paths behind /ar", async () => {
    const proxy = await load();
    on();
    expect(rewriteOf(await proxy(req("/ar/products/rose?x=1")))).toContain("/acme~ar/products/rose?x=1");
    expect(rewriteOf(await proxy(req("/ar")))).toMatch(/\/acme~ar$/);
    expect(rewriteOf(await proxy(req("/products/rose")))).toContain("/acme/products/rose");
  });

  it("do not exist for a shop that has not turned Arabic on", async () => {
    const proxy = await load();
    expect(rewriteOf(await proxy(req("/ar/products/rose")))).toContain("/acme/ar/products/rose");
    const home = req("/");
    home.cookies.set("rq_lang", "ar");
    expect((await proxy(home)).status).toBe(200);
  });

  it("open first when the shop put Arabic first, unless the visitor chose English", async () => {
    const proxy = await load();
    on(true);
    const home = await proxy(req("/?utm_source=x"));
    expect(home.status).toBe(307);
    expect(home.headers.get("location")).toBe("https://acme.requital.io/ar?utm_source=x");
    expect(home.headers.get("cache-control")).toBe("no-store");
    const chose = req("/");
    chose.cookies.set("rq_lang", "en");
    expect((await proxy(chose)).status).toBe(200);
    // A shared link opens as it was shared.
    expect((await proxy(req("/products/rose"))).status).toBe(200);
  });

  it("stay Arabic through a redirect to the shop's own address", async () => {
    const proxy = await load();
    answer = { status: 200, body: { subdomain: "acme", canonicalHost: "acme.com", arabic: { first: false } } };
    const res = await proxy(req("/ar/products/rose"));
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://acme.com/ar/products/rose");
  });
});
