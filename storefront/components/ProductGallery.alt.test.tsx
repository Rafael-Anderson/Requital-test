import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import ProductGallery from "./ProductGallery";

vi.mock("@/lib/shop-context", () => ({ useShop: () => ({ shop: null }) }));

describe("ProductGallery alt text", () => {
  it("uses the merchant's alt text for the image, else the product name", () => {
    const urls = ["/uploads/products/1/red-roses-1.png", "/uploads/products/1/red-roses-2.png"];
    const { rerender } = render(
      <ProductGallery images={urls} activeIndex={0} onActiveIndexChange={() => {}} productName="Red Roses" altByUrl={{ [urls[0]]: "Twelve red roses in a box" }} zoomEnabled={false} />,
    );
    expect(screen.getByAltText("Twelve red roses in a box")).toBeTruthy();
    rerender(<ProductGallery images={urls} activeIndex={1} onActiveIndexChange={() => {}} productName="Red Roses" altByUrl={{ [urls[0]]: "Twelve red roses in a box" }} zoomEnabled={false} />);
    expect(screen.getByAltText("Red Roses")).toBeTruthy();
  });
});
