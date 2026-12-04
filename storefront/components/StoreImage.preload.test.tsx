import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, render } from "@testing-library/react";

const preload = vi.fn();
vi.mock("react-dom", async (orig) => ({ ...(await orig<typeof import("react-dom")>()), preload: (...a: unknown[]) => preload(...a) }));
vi.mock("@/lib/api", () => ({ resolveImageUrl: (p: string | null) => p }));

import StoreImage from "./StoreImage";

afterEach(() => {
  cleanup();
  preload.mockReset();
});

describe("StoreImage priority preload", () => {
  it("the page's main image is preloaded in <head> with fetchpriority high and the same file", () => {
    const { container } = render(<StoreImage src="https://cdn.example.com/hero.jpg" alt="" sizes="100vw" priority />);
    const img = container.querySelector("img")!;
    expect(img.getAttribute("fetchpriority")).toBe("high");
    expect(img.getAttribute("loading")).toBe("eager");
    expect(preload).toHaveBeenCalledWith(img.getAttribute("src"), expect.objectContaining({ as: "image", fetchPriority: "high" }));
  });

  it("any other image is not preloaded", () => {
    render(<StoreImage src="https://cdn.example.com/tile.jpg" alt="" sizes="25vw" />);
    render(<StoreImage src="https://cdn.example.com/next.jpg" alt="" sizes="25vw" eager />);
    expect(preload).not.toHaveBeenCalled();
  });
});
