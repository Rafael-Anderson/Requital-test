import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import CollectionNav from "./CollectionNav";

let themeConfig: unknown = null;
let pathname = "/";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("@/lib/shop-context", () => ({
  useShop: () => ({ shopSlug: "s", shopBasePath: "", previewToken: undefined, themeConfig }),
}));
vi.mock("@/lib/api", () => ({
  listCollections: vi.fn().mockResolvedValue([
    { id: 1, name: "Roses", slug: "roses", parentCollectionId: null },
    { id: 2, name: "Tulips", slug: "tulips", parentCollectionId: null },
  ]),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  pathname = "/";
  themeConfig = null;
});

const themed = (style?: string) => ({ header: { blocks: [{ type: "nav_menu", settings: style ? { style } : {} }] } });

describe("CollectionNav (N4)", () => {
  it("default: the full-width bar with its border, wrapper and grey pills (unchanged)", async () => {
    const { container } = render(<CollectionNav />);
    const link = await screen.findByRole("link", { name: "Roses" });
    expect(container.firstElementChild!.tagName).toBe("NAV");
    expect(container.firstElementChild!.className).toContain("border-t");
    expect(link.className).toContain("rounded-full");
    expect(link.className).toContain("text-zinc-600");
  });

  it("inline: no border or page-width wrapper, and it may shrink inside its header cell (it overflowed into the logo)", async () => {
    const { container } = render(<CollectionNav inline />);
    await screen.findByRole("link", { name: "Roses" });
    const root = container.firstElementChild as HTMLElement;
    expect(root.tagName).toBe("DIV");
    expect(root.className).toContain("min-w-0");
    expect(root.className).not.toContain("border-t");
    expect(root.innerHTML).not.toContain("max-w-7xl");
  });

  it("follows the nav_menu block's link style instead of fixed grey pills (illegible on a dark band)", async () => {
    themeConfig = themed("caps");
    render(<CollectionNav inline />);
    const link = await screen.findByRole("link", { name: "Roses" });
    expect(link.className).toContain("uppercase");
    expect(link.className).not.toContain("text-zinc-600");
  });

  // jsdom lays nothing out, so each measured copy is given its line here.
  function linesAt(tops: number[]) {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const copy = this.parentElement?.closest("[inert]");
      const i = copy ? Array.from(copy.children).indexOf(this) : 0;
      return { top: tops[i] ?? 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) };
    });
  }

  it("on a phone the collections that do not fit are behind a chevron, never scrolled to", async () => {
    linesAt([0, 32]);
    render(<CollectionNav />);
    const toggle = await screen.findByRole("button", { name: "Show all collections" });
    expect(screen.getByRole("link", { name: "Roses", hidden: true }).className).not.toContain("max-md:hidden");
    expect(screen.getByRole("link", { name: "Tulips", hidden: true }).className).toContain("max-md:hidden");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Show fewer collections" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("link", { name: "Tulips", hidden: true }).className).not.toContain("max-md:hidden");
  });

  it("the collection being looked at is shown even when it would not fit in its own place", async () => {
    pathname = "/collections/tulips";
    linesAt([0, 32]);
    render(<CollectionNav />);
    await screen.findByRole("button", { name: "Show all collections" });
    expect(screen.getByRole("link", { name: "Tulips", hidden: true }).className).not.toContain("max-md:hidden");
    expect(screen.getByRole("link", { name: "Roses", hidden: true }).className).toContain("max-md:hidden");
  });

  it("no chevron when everything fits, and a themed shop's follows the header text colour", async () => {
    linesAt([0, 0]);
    render(<CollectionNav />);
    await screen.findByRole("link", { name: "Roses" });
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    themeConfig = themed();
    linesAt([0, 32]);
    render(<CollectionNav />);
    const toggle = await screen.findByRole("button", { name: "Show all collections" });
    expect(toggle.className).toContain("opacity-70");
    expect(toggle.className).not.toContain("--color-collection-arrow");
  });
});
