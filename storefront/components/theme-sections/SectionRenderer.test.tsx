import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { ThemeSection } from "@/lib/theme-config-types";

// Each section renders a marker; only the entrance wrapper is under test.
const stub = vi.hoisted(() => (name: string) => ({
  default: ({ sectionId }: { sectionId: string }) => <div data-testid={`${name}-${sectionId}`}>{name}</div>,
}));
vi.mock("./AnnouncementBarSectionThemed", () => stub("announcement"));
vi.mock("./HeroSection", () => stub("hero"));
vi.mock("./FeaturedCollectionsSection", () => stub("featured"));
vi.mock("./ProductGridSection", () => stub("grid"));
vi.mock("./TestimonialsSection", () => stub("testimonials"));
vi.mock("./RichTextSection", () => stub("rich"));
vi.mock("./ImageTextSection", () => stub("imagetext"));
vi.mock("./NewsletterSection", () => stub("newsletter"));
vi.mock("./BrandsSection", () => stub("brands"));
vi.mock("./ProductTabsSection", () => stub("tabs"));
vi.mock("./TrustBarSection", () => stub("trust"));
vi.mock("./SectionWrapper", () => ({ default: ({ children }: { children: React.ReactNode }) => <section>{children}</section> }));

import SectionRenderer from "./SectionRenderer";

// jsdom has no IntersectionObserver; the wrapper only needs it to exist.
vi.stubGlobal(
  "IntersectionObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

afterEach(cleanup);

const sec = (id: string, type: string, order: number, entrance = "slide-up") =>
  ({ id, type, order, visible: true, settings: { motion: { entrance } }, blocks: [] }) as unknown as ThemeSection;

const animated = (el: HTMLElement) => !!el.closest('[class*="theme-anim-"]');

describe("SectionRenderer entrance animations", () => {
  it("the first screen (first two sections) renders without an entrance, everything below keeps it", () => {
    const { getByTestId } = render(
      <SectionRenderer
        sections={[sec("a", "announcement_bar", 0, "fade-in"), sec("h", "hero", 1, "blur-in"), sec("f", "featured_collections", 2, "scale-in"), sec("g", "product_grid", 3)]}
      />,
    );
    expect(animated(getByTestId("announcement-a"))).toBe(false);
    // The hero (the page's largest image) is visible in the server HTML, not held at opacity 0.
    expect(animated(getByTestId("hero-h"))).toBe(false);
    expect(animated(getByTestId("featured-f"))).toBe(true);
    expect(animated(getByTestId("grid-g"))).toBe(true);
  });

  it("a hero placed third is still treated as the first screen", () => {
    const { getByTestId } = render(
      <SectionRenderer sections={[sec("a", "announcement_bar", 0), sec("t", "trust_bar", 1), sec("h", "hero", 2), sec("g", "product_grid", 3)]} />,
    );
    expect(animated(getByTestId("hero-h"))).toBe(false);
    expect(animated(getByTestId("grid-g"))).toBe(true);
  });
});
