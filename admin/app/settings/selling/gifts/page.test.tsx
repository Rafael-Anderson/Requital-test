import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToastProvider } from "@/components/ui/Toast";
import { giftNote } from "@/lib/gift";

vi.mock("@/lib/api", () => ({ getShop: vi.fn(), updateShop: vi.fn() }));
import { getShop, updateShop } from "@/lib/api";
import GiftsPage from "./page";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getShop).mockResolvedValue({ giftOptionsEnabled: false, occasionRemindersEnabled: false } as never);
  vi.mocked(updateShop).mockResolvedValue({} as never);
});

describe("gift settings", () => {
  it("start off, and reminders need gift options first", async () => {
    render(<ToastProvider><GiftsPage /></ToastProvider>);
    const gifts = await screen.findByRole("checkbox", { name: "Offer gift options" });
    const reminders = screen.getByRole("checkbox", { name: /Email customers before/ });
    expect(gifts).not.toBeChecked();
    expect(reminders).toBeDisabled();
    fireEvent.click(gifts);
    fireEvent.click(reminders);
    fireEvent.click(screen.getByRole("button", { name: /Save changes/ }));
    await waitFor(() => expect(updateShop).toHaveBeenCalledWith({ giftOptionsEnabled: true, occasionRemindersEnabled: true }));
  });
});

// The same cases as backend/src/common/order-gift.spec.ts.
describe("giftNote", () => {
  it("tells the shop what to keep quiet about", () => {
    expect(giftNote({ isGift: false, giftHidePrices: true })).toBeNull();
    expect(giftNote({ isGift: true })).toBe("This is a gift");
    expect(giftNote({ isGift: true, giftHidePrices: true })).toBe("Gift. Do not tell them what it cost");
    expect(giftNote({ isGift: true, giftHidePrices: true, giftHideSender: true })).toBe("Surprise gift. Do not tell them who it is from or what it cost");
  });
});
