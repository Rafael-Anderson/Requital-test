import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import StoreImage from "./StoreImage";

// An <img> in the server's HTML can finish before React attaches its handlers, so no load event arrives.
function finishedImages(naturalWidth: number) {
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(naturalWidth > 0);
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(naturalWidth);
}

afterEach(() => vi.restoreAllMocks());

describe("StoreImage", () => {
  it("reports a photo that had already loaded, so a card that fades it in does not keep it invisible", () => {
    finishedImages(400);
    const onLoad = vi.fn();
    render(<StoreImage src="/rose.jpg" alt="Rose" sizes="100px" onLoad={onLoad} />);
    expect(onLoad).toHaveBeenCalledTimes(1);
  });

  it("says nothing while the photo is still loading", () => {
    finishedImages(0);
    const onLoad = vi.fn();
    render(<StoreImage src="/rose.jpg" alt="Rose" sizes="100px" onLoad={onLoad} />);
    expect(onLoad).not.toHaveBeenCalled();
  });
});
