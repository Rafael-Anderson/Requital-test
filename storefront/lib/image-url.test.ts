import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEVICE_SIZES, IMAGE_SIZES, IMAGE_WIDTHS, backgroundImageUrl, isOptimizableImage, optimizedImageUrl, responsiveImageAttrs } from "./image-url";

const API = "https://api.requital.io";

describe("isOptimizableImage", () => {
  it("routes our own uploads on the public API origin to the prepared copies", () => {
    expect(isOptimizableImage(`${API}/uploads/products/11/a.png`, API)).toBe(true);
    expect(isOptimizableImage(`${API}/uploads/theme/11/b.JPG?x=1`, API)).toBe(true);
  });
  it("leaves everything else alone", () => {
    expect(isOptimizableImage("https://cdn.example.com/uploads/a.png", API)).toBe(false);
    expect(isOptimizableImage(`${API}/other/a.png`, API)).toBe(false);
    expect(isOptimizableImage(`${API}/uploads/a.svg`, API)).toBe(false);
    expect(isOptimizableImage(`${API}/uploads/a.gif`, API)).toBe(false);
    expect(isOptimizableImage(null, API)).toBe(false);
  });
  it("does so on a developer's computer too, so tests see what shoppers see", () => {
    expect(isOptimizableImage("http://localhost:3000/uploads/a.png")).toBe(true);
  });
});

describe("responsiveImageAttrs", () => {
  it("offers widths up to twice the drawn width, from the configured list only", () => {
    const { src, srcSet } = responsiveImageAttrs(`${API}/uploads/a.png`, 300);
    const widths = srcSet.split(", ").map((c) => Number(c.split(" ")[1].replace("w", "")));
    expect(widths).toEqual([64, 128, 256, 384, 640]);
    expect(src).toBe(optimizedImageUrl(`${API}/uploads/a.png`, 384));
    expect(src).toBe("/_photos/a.png.w384.webp");
  });
  it("caps full-width images at 1920", () => {
    const { srcSet } = responsiveImageAttrs(`${API}/uploads/a.png`, 1920);
    expect(srcSet.endsWith(".w1920.webp 1920w")).toBe(true);
  });
});

describe("backgroundImageUrl", () => {
  it("is the widest copy of an upload, and any other address as it is", () => {
    expect(backgroundImageUrl("http://localhost:3000/uploads/theme/1/b.png?v=2")).toBe("/_photos/theme/1/b.png.w1920.webp");
    expect(backgroundImageUrl("https://cdn.example.com/b.png")).toBe("https://cdn.example.com/b.png");
  });
});

describe("the widths", () => {
  it("are the ones the API keeps ready, and next.config.ts still knows them", () => {
    const api = readFileSync(join(process.cwd(), "../backend/src/storage/photo-sizes.ts"), "utf8");
    const list = /PHOTO_WIDTHS = \[([^\]]+)\]/.exec(api)![1].split(",").map((w) => w.trim()).filter(Boolean).map(Number);
    expect(list).toEqual([...IMAGE_WIDTHS]);
    const config = readFileSync(join(process.cwd(), "next.config.ts"), "utf8");
    expect(config).toContain(`deviceSizes: [${DEVICE_SIZES.join(", ")}]`);
    expect(config).toContain(`imageSizes: [${IMAGE_SIZES.join(", ")}]`);
    expect(config).toContain('source: "/_photos/:path*"');
  });
});
