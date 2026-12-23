import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import StoreImage from "./StoreImage";

const photo = <StoreImage src="/rose.jpg" alt="Rose" sizes="100px" fadeIn />;
const arrived = (yes: boolean) => vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(yes);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("StoreImage fadeIn", () => {
  it("never hides the photo in the server's HTML, which may be all a shopper ever gets", () => {
    expect(renderToString(photo)).not.toContain("opacity");
  });

  it("shows a photo that arrived before the page's script did", () => {
    arrived(true);
    render(photo);
    expect(screen.getByAltText("Rose").style.opacity).toBe("");
  });

  it("hides a photo that is still on its way, and shows it when it arrives", () => {
    arrived(false);
    render(photo);
    const img = screen.getByAltText("Rose");
    expect(img.style.opacity).toBe("0");
    fireEvent.load(img);
    expect(img.style.opacity).toBe("");
  });

  it("stops hiding a photo that cannot load, so its description can be read", () => {
    arrived(false);
    render(photo);
    const img = screen.getByAltText("Rose");
    fireEvent.error(img);
    expect(img.style.opacity).toBe("");
  });
});
