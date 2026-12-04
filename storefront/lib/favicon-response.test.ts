import { describe, expect, it, vi } from "vitest";
import { faviconResponse } from "./favicon-response";

vi.mock("./api", () => ({
  getShop: vi.fn(),
  getThemeConfig: vi.fn(),
  resolveImageUrl: (p: string | null) => (p ? (p.startsWith("http") ? p : `https://api.example.com${p}`) : null),
}));

const shop = (o: Record<string, unknown>) => ({ faviconUrl: null, logoUrl: null, ...o });

describe("faviconResponse (/favicon.ico on a shop host)", () => {
  it("a shop with no favicon and no logo gets the neutral default image, 200", async () => {
    const res = await faviconResponse("rose", {
      getShop: vi.fn().mockResolvedValue(shop({})),
      getThemeConfig: vi.fn().mockResolvedValue(null),
    } as never);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it("a shop with a favicon redirects to it; with only a logo, to the logo", async () => {
    const withFavicon = await faviconResponse("rose", {
      getShop: vi.fn().mockResolvedValue(shop({ faviconUrl: "/uploads/f.png", logoUrl: "/uploads/l.png" })),
      getThemeConfig: vi.fn().mockResolvedValue(null),
    } as never);
    expect(withFavicon.status).toBe(302);
    expect(withFavicon.headers.get("location")).toBe("https://api.example.com/uploads/f.png");
    const withLogo = await faviconResponse("rose", {
      getShop: vi.fn().mockResolvedValue(shop({ logoUrl: "/uploads/l.png" })),
      getThemeConfig: vi.fn().mockResolvedValue(null),
    } as never);
    expect(withLogo.headers.get("location")).toBe("https://api.example.com/uploads/l.png");
  });

  it("never a 404, even when the shop cannot be read", async () => {
    const res = await faviconResponse("rose", {
      getShop: vi.fn().mockRejectedValue(new Error("down")),
      getThemeConfig: vi.fn().mockRejectedValue(new Error("down")),
    } as never);
    expect(res.status).toBe(200);
  });
});
