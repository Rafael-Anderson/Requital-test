import { afterEach, describe, expect, it, vi } from "vitest";
import { backendFeedPath, serveMerchantFeed } from "./merchant-feed";

afterEach(() => vi.unstubAllGlobals());

describe("merchant feed relay", () => {
  it("forwards only a well-formed token", () => {
    expect(backendFeedPath("acme", null)).toBe("/public/acme/feeds/google-merchant.xml");
    expect(backendFeedPath("acme", "0123456789abcdef0123456789abcdef")).toBe(
      "/public/acme/feeds/google-merchant.xml?token=0123456789abcdef0123456789abcdef",
    );
    expect(backendFeedPath("acme", "x&y=1")).toBe("/public/acme/feeds/google-merchant.xml");
  });

  it("streams the backend body through with XML headers and the ETag", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('<?xml version="1.0"?><rss/>', { status: 200, headers: { ETag: '"e1"' } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await serveMerchantFeed(new Request("https://acme.requital.io/feeds/google-merchant.xml"), "acme");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    expect(res.headers.get("etag")).toBe('"e1"');
    expect(await res.text()).toContain("<rss/>");
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/public\/acme\/feeds\/google-merchant\.xml$/);
  });

  it("a 404 stays a 404 and a backend failure is a 503", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x", { status: 404 })));
    expect((await serveMerchantFeed(new Request("https://a.requital.io/feeds/google-merchant.xml"), "a")).status).toBe(404);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    expect((await serveMerchantFeed(new Request("https://a.requital.io/feeds/google-merchant.xml"), "a")).status).toBe(503);
  });
});
