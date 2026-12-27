import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";
import type { ReadyStepKey } from "@/lib/types";
import GetReady from "./GetReady";

vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { name: "Jane Doe", role: "admin" } }) }));
vi.mock("@/lib/api", () => ({
  getReadyList: vi.fn(),
  hideReadyList: vi.fn(),
  resendVerification: vi.fn(),
  updateShop: vi.fn(),
  getShopBasics: vi.fn().mockResolvedValue({}),
  storefrontUrlFor: () => "https://petals.requital.io",
}));
import { getReadyList, hideReadyList, updateShop } from "@/lib/api";

const KEYS: ReadyStepKey[] = ["products", "delivery", "payment", "look", "policies", "email", "open", "order"];
const answer = (...done: ReadyStepKey[]) => ({ active: true, steps: KEYS.map((key) => ({ key, done: done.includes(key), count: 2 })) });

function show(onOver = vi.fn()) {
  render(
    <ToastProvider>
      <GetReady onOver={onOver} onOpened={vi.fn()} />
    </ToastProvider>,
  );
  return onOver;
}

beforeEach(() => vi.clearAllMocks());

describe("Get ready to open", () => {
  it("opens the first thing that is left and counts the rest", async () => {
    vi.mocked(getReadyList).mockResolvedValue(answer("products", "payment"));
    show();
    expect(await screen.findByText("2 of 8 done")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Set up your delivery/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Set up delivery" })).toHaveAttribute("href", "/get-ready/delivery");
  });

  it("says what comes first instead of letting the shop open too early", async () => {
    vi.mocked(getReadyList).mockResolvedValue(answer("products"));
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: /Open your shop/ }));
    expect(screen.getByRole("button", { name: "Open my shop" })).toBeDisabled();
    expect(screen.getByText(/First: set up your delivery, confirm your email address/)).toBeInTheDocument();
  });

  it("opens the shop and reads the list again", async () => {
    vi.mocked(getReadyList).mockResolvedValue(answer("products", "delivery", "payment", "look", "policies", "email"));
    vi.mocked(updateShop).mockResolvedValue({} as never);
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "Open my shop" }));
    expect(updateShop).toHaveBeenCalledWith({ published: true });
    await waitFor(() => expect(getReadyList).toHaveBeenCalledTimes(2));
  });

  it("asks before it hides for good", async () => {
    vi.mocked(getReadyList).mockResolvedValue(answer());
    vi.mocked(hideReadyList).mockResolvedValue({ active: false, steps: [] });
    const user = userEvent.setup();
    const onOver = show();
    await user.click(await screen.findByRole("button", { name: "Hide this list" }));
    expect(hideReadyList).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Hide the list" }));
    await waitFor(() => expect(onOver).toHaveBeenCalled());
    expect(hideReadyList).toHaveBeenCalledTimes(1);
  });

  it("shows nothing for a shop without a list", async () => {
    vi.mocked(getReadyList).mockResolvedValue({ active: false, steps: [] });
    const onOver = show();
    await waitFor(() => expect(onOver).toHaveBeenCalled());
    expect(screen.queryByText("Get ready to open")).not.toBeInTheDocument();
  });

  it("gives the shop's address when everything is done", async () => {
    vi.mocked(getReadyList).mockResolvedValue(answer(...KEYS));
    show();
    expect(await screen.findByText("You are ready")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "petals.requital.io" })[0]).toHaveAttribute("href", "https://petals.requital.io");
    expect(screen.queryByText("Hide this list")).not.toBeInTheDocument();
  });
});
