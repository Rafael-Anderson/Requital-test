import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import BnplWidgetCard from "./BnplWidgetCard";

afterEach(cleanup);

vi.mock("./TamaraWidget", () => ({
  default: () => <div>tamara-widget</div>,
}));

describe("BnplWidgetCard", () => {
  // TAMARA_WIDGET_ENABLED kill switch (see BnplWidgetCard.tsx): Tamara was
  // never visually verified against a real key, so it stays hidden even when a
  // shop has tamaraPublicKey configured. Tabby is no longer in this card at all
  // (TabbyPromoBanner, under the price).
  it("renders nothing while TAMARA_WIDGET_ENABLED is off, even with a Tamara key", () => {
    const { container } = render(<BnplWidgetCard tamaraPublicKey="pk_tamara" price="100.00" />);
    expect(screen.queryByText("tamara-widget")).not.toBeInTheDocument();
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing without a Tamara key", () => {
    const { container } = render(<BnplWidgetCard tamaraPublicKey={null} price="100.00" />);
    expect(container).toBeEmptyDOMElement();
  });
});
