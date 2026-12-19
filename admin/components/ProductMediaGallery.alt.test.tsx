import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import ProductMediaGallery from "./ProductMediaGallery";

vi.mock("@/lib/api", () => ({ resolveImageUrl: (p: string) => p, uploadProductImage: vi.fn() }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => vi.fn() }));

describe("ProductMediaGallery alt text", () => {
  it("shows the product name as the default and writes the typed alt per image", () => {
    const onChange = vi.fn();
    render(
      <ProductMediaGallery
        images={[{ url: "/a.png", order: 0 }, { url: "/b.png", order: 1, alt: "Side view" }]}
        onChange={onChange}
        productName="Red Roses"
      />,
    );
    const first = screen.getByLabelText("Alt text for image 1") as HTMLInputElement;
    expect(first.placeholder).toBe("Red Roses");
    expect((screen.getByLabelText("Alt text for image 2") as HTMLInputElement).value).toBe("Side view");
    fireEvent.change(first, { target: { value: "Twelve red roses" } });
    expect(onChange).toHaveBeenCalledWith([
      { url: "/a.png", order: 0, alt: "Twelve red roses" },
      { url: "/b.png", order: 1, alt: "Side view" },
    ]);
  });
});
