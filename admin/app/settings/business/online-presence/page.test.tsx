import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";
import type { Shop } from "@/lib/types";
import OnlinePresencePage from "./page";

afterEach(cleanup);

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, getShop: vi.fn(), updateShop: vi.fn() };
});
import { getShop, updateShop } from "@/lib/api";

function shopWith(socialLinks: unknown): Shop {
  return { id: 1, name: "Shop", socialLinks } as unknown as Shop;
}

function renderPage() {
  return render(
    <ToastProvider>
      <OnlinePresencePage />
    </ToastProvider>,
  );
}

describe("Online presence: social links", () => {
  beforeEach(() => {
    vi.mocked(getShop).mockReset();
    vi.mocked(updateShop).mockReset();
    vi.mocked(updateShop).mockImplementation(async (dto) => shopWith((dto as { socialLinks: unknown }).socialLinks));
  });

  it("loads a legacy JSON-string row and saves (the live bug)", async () => {
    vi.mocked(getShop).mockResolvedValue(
      shopWith('{"instagram":"https://www.instagram.com/dff","facebook":"https://www.facebook.com/dff/"}'),
    );
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByDisplayValue("https://www.instagram.com/dff")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Save changes/ }));
    await waitFor(() => expect(updateShop).toHaveBeenCalledTimes(1));
    expect(updateShop).toHaveBeenCalledWith({
      socialLinks: { instagram: "https://www.instagram.com/dff", facebook: "https://www.facebook.com/dff/" },
    });
    expect(await screen.findByText("Social links saved")).toBeTruthy();
  });

  it("toggles Facebook on, saves the URL, and normalises an @handle", async () => {
    vi.mocked(getShop).mockResolvedValue(shopWith(null));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: /Facebook/ }));
    await user.click(screen.getByRole("button", { name: /Instagram/ }));
    await user.type(screen.getByLabelText("Facebook"), "https://www.facebook.com/requital.io");
    await user.type(screen.getByLabelText("Instagram"), "@requital.io");
    await user.click(screen.getByRole("button", { name: /Save changes/ }));
    await waitFor(() => expect(updateShop).toHaveBeenCalledTimes(1));
    expect(updateShop).toHaveBeenCalledWith({
      socialLinks: { instagram: "https://www.instagram.com/requital.io", facebook: "https://www.facebook.com/requital.io" },
    });
  });

  it("shows an inline error and a toast, and does not save, on a wrong link", async () => {
    vi.mocked(getShop).mockResolvedValue(shopWith(null));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: /X \(Twitter\)/ }));
    await user.type(screen.getByLabelText("X (Twitter)"), "https://dropbox.com/requital");
    await user.click(screen.getByRole("button", { name: /Save changes/ }));
    expect(await screen.findByText("This doesn't look like a link to X (Twitter)")).toBeTruthy();
    expect(await screen.findByText("Some links need fixing. Check the highlighted fields.")).toBeTruthy();
    expect(updateShop).not.toHaveBeenCalled();
  });

  it("switching a platform off drops its link from the save", async () => {
    vi.mocked(getShop).mockResolvedValue(shopWith({ instagram: "https://instagram.com/a", facebook: "https://facebook.com/a" }));
    const user = userEvent.setup();
    renderPage();
    await screen.findByDisplayValue("https://instagram.com/a");
    await user.click(screen.getByRole("button", { name: /Facebook/ }));
    await user.click(screen.getByRole("button", { name: /Save changes/ }));
    await waitFor(() => expect(updateShop).toHaveBeenCalledWith({ socialLinks: { instagram: "https://instagram.com/a" } }));
  });
});
