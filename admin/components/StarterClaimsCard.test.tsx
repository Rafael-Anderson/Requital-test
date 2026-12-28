import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import StarterClaimsCard from "./StarterClaimsCard";
import { ToastProvider } from "@/components/ui/Toast";
import { answerStarterClaim, getStarterClaims } from "@/lib/api";

vi.mock("@/lib/api", () => ({ getStarterClaims: vi.fn(), answerStarterClaim: vi.fn() }));

const claims = [
  { id: "p1", text: "Next-day delivery", where: "trust bar" },
  { id: "p2", text: "Thousands of 5-star gifts", where: "header" },
];
const show = () =>
  render(
    <ToastProvider>
      <StarterClaimsCard />
    </ToastProvider>,
  );

describe("StarterClaimsCard", () => {
  beforeEach(() => vi.mocked(getStarterClaims).mockResolvedValue({ themeId: 7, claims }));
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("opens the exact part in the editor", async () => {
    show();
    const edit = await screen.findByRole("link", { name: "Edit: Next-day delivery" });
    expect(edit.getAttribute("href")).toBe("/theme/7/builder?panel=sections&node=p1");
  });

  it("removes or keeps one with one tap, and goes away when all are answered", async () => {
    vi.mocked(answerStarterClaim)
      .mockResolvedValueOnce({ themeId: 7, claims: [claims[1]] })
      .mockResolvedValueOnce({ themeId: 7, claims: [] });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Remove: Next-day delivery" }));
    await waitFor(() => expect(answerStarterClaim).toHaveBeenCalledWith(7, "p1", "remove"));
    await waitFor(() => expect(screen.queryByText("Next-day delivery")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "It is true: Thousands of 5-star gifts" }));
    await waitFor(() => expect(screen.queryByTestId("starter-claims")).toBeNull());
    expect(answerStarterClaim).toHaveBeenLastCalledWith(7, "p2", "keep");
  });

  it("shows nothing when there is nothing to answer", async () => {
    vi.mocked(getStarterClaims).mockResolvedValue({ themeId: 7, claims: [] });
    show();
    await waitFor(() => expect(getStarterClaims).toHaveBeenCalled());
    expect(screen.queryByTestId("starter-claims")).toBeNull();
  });
});
