import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEVICE_SIZES, IMAGE_SIZES, isOptimizableImage, optimizedImageUrl, responsiveImageAttrs } from "./image-url";

const API = "https://api.requital.io";

describe("isOptimizableImage", () => {
  it("routes our own uploads on the public API origin through the optimiser", () => {
    expect(isOptimizableImage(`${API}/uploads/products/11/a.png`, API, true)).toBe(true);
    expect(isOptimizableImage(`${API}/uploads/theme/11/b.JPG?x=1`, API, true)).toBe(true);
  });
  it("leaves everything else alone", () => {
    expect(isOptimizableImage("https://cdn.example.com/uploads/a.png", API, true)).toBe(false);
    expect(isOptimizableImage(`${API}/other/a.png`, API, true)).toBe(false);
    expect(isOptimizableImage(`${API}/uploads/a.svg`, API, true)).toBe(false);
    expect(isOptimizableImage(`${API}/uploads/a.gif`, API, true)).toBe(false);
    expect(isOptimizableImage(null, API, true)).toBe(false);
  });
  it("never optimises when the API origin is local (dev, CI, e2e: the optimiser refuses local addresses)", () => {
    expect(isOptimizableImage("http://localhost:3000/uploads/a.png")).toBe(false);
  });
});

describe("responsiveImageAttrs", () => {
  it("offers widths up to twice the drawn width, from the configured list only", () => {
    const { src, srcSet } = responsiveImageAttrs(`${API}/uploads/a.png`, 300);
    const widths = srcSet.split(", ").map((c) => Number(c.split(" ")[1].replace("w", "")));
    expect(widths).toEqual([64, 128, 256, 384, 640]);
    expect(src).toBe(optimizedImageUrl(`${API}/uploads/a.png`, 384));
    expect(src).toContain("url=https%3A%2F%2Fapi.requital.io%2Fuploads%2Fa.png");
  });
  it("caps full-width images at 1920", () => {
    const { srcSet } = responsiveImageAttrs(`${API}/uploads/a.png`, 1920);
    expect(srcSet.endsWith("w=1920&q=75 1920w")).toBe(true);
  });
});

describe("next.config.ts image sizes", () => {
  it("match the widths this helper asks for (any other width is a 400)", () => {
    const config = readFileSync(join(process.cwd(), "next.config.ts"), "utf8");
    expect(config).toContain(`deviceSizes: [${DEVICE_SIZES.join(", ")}]`);
    expect(config).toContain(`imageSizes: [${IMAGE_SIZES.join(", ")}]`);
    expect(config).toContain("qualities: [75]");
  });
});
