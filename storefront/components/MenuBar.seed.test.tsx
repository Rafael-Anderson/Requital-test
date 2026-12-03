import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import type { MenuItem } from "@/lib/types";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
const getMenu = vi.fn().mockResolvedValue([]);
vi.mock("@/lib/api", () => ({ getMenu: (...a: unknown[]) => getMenu(...a), listCollections: vi.fn().mockResolvedValue([]) }));

const menu = [
  { id: 1, label: "Roses", type: "LINK", style: null, collectionId: 3, collection: { id: 3, name: "Roses", slug: "roses" }, collections: [], columns: [] },
] as unknown as MenuItem[];

let initialMenu: MenuItem[] | undefined = menu;
let previewToken: string | undefined;
vi.mock("@/lib/shop-context", () => ({
  useShop: () => ({ shopSlug: "s", shopBasePath: "", previewToken, previewMode: false, themeConfig: null, initialMenu }),
}));

import MenuBar from "./MenuBar";

describe("MenuBar with the server-rendered menu", () => {
  it("renders the menu in the first render and does not fetch it again", async () => {
    // The first render is the server HTML: the nav row is there, so it never pushes the page down later.
    expect(renderToString(<MenuBar />)).toContain("Roses");
    render(<MenuBar />);
    expect(screen.getAllByText("Roses").length).toBeGreaterThan(0);
    expect(getMenu).not.toHaveBeenCalled();
  });

  it("fetches as before when there is no seed (preview session, failed server fetch)", async () => {
    initialMenu = undefined;
    previewToken = "t";
    getMenu.mockResolvedValueOnce(menu);
    render(<MenuBar />);
    expect(getMenu).toHaveBeenCalledWith("s", "t");
    // Wait for the fetched menu to render: ending the test with the fetch's state
    // update still queued lets React run it after the environment is torn down
    // ("window is not defined" as an unhandled error, a red CI run).
    expect((await screen.findAllByText("Roses")).length).toBeGreaterThan(0);
  });
});
