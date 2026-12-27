import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ReadyToSellPage from "./page";
import { getReadyShop, listReadyShops, type ReadyShop, type ShopProblem } from "@/lib/platform-api";
import { startImpersonation } from "@/lib/impersonation";

vi.mock("@/lib/platform-api", () => ({ getReadyShop: vi.fn(), listReadyShops: vi.fn() }));
vi.mock("@/lib/impersonation", () => ({ startImpersonation: vi.fn() }));

const shop = (id: number, name: string, open = true): ReadyShop => ({
  id,
  name,
  address: `https://${id}.example.com/`,
  open,
  suspended: false,
  lastOrderAt: null,
  lastLoginAt: new Date().toISOString(),
});
const problem = (key: string, level: ShopProblem["level"], over: Partial<ShopProblem> = {}): ShopProblem => ({
  key,
  level,
  title: `Title ${key}`,
  detail: "Why.",
  screen: "/products",
  ...over,
});
const problems: Record<number, ShopProblem[]> = {
  1: [],
  2: [problem("pay", "stop", { screen: "/integrations/payments" }), problem("photo", "lose", { examples: ["Red roses"] })],
  3: [problem("words", "better")],
};

describe("Ready to sell page", () => {
  beforeEach(() => {
    vi.mocked(listReadyShops).mockResolvedValue([shop(1, "Good shop"), shop(2, "Broken shop"), shop(3, "Closed shop", false)]);
    vi.mocked(getReadyShop).mockImplementation(async (id) => ({
      ...shop(id, "x"),
      checkedAt: new Date().toISOString(),
      problems: problems[id],
      notChecked: id === 2 ? ["The sitemap could not be opened."] : [],
    }));
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("puts the worst open shop first and says what stops it", async () => {
    render(<ReadyToSellPage />);
    expect(await screen.findByText("1 open shop cannot take an order.")).toBeTruthy();
    const names = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(names[0]).toContain("Broken shop");
    expect(names[1]).toContain("Good shop");
    expect(names[2]).toContain("Not open yet");
    expect(names[0]).toContain("1 stops sales");
    expect(names[1]).toContain("Nothing found");
  });

  it("opens the right screen of that shop, and looks again only when asked", async () => {
    render(<ReadyToSellPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Broken shop/ }));
    const button = await screen.findByRole("button", { name: "Open the screen for: Title pay" });
    expect(screen.getByText("Red roses")).toBeTruthy();
    expect(screen.getByText("The sitemap could not be opened.")).toBeTruthy();
    fireEvent.click(button);
    await waitFor(() => expect(startImpersonation).toHaveBeenCalledWith(2, "/integrations/payments"));
    expect(vi.mocked(getReadyShop).mock.calls.every(([, again]) => !again)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Look again" }));
    await waitFor(() => expect(getReadyShop).toHaveBeenCalledWith(2, true));
  });

  it("does not call a shop fine when it could not be looked at", async () => {
    vi.mocked(getReadyShop).mockRejectedValue(new Error("down"));
    render(<ReadyToSellPage />);
    expect(await screen.findByText("Some shops could not be looked at.")).toBeTruthy();
    const first = screen.getAllByRole("listitem")[0];
    expect(within(first).getByText("Could not be looked at")).toBeTruthy();
  });
});
