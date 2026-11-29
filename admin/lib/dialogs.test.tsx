import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { confirmDialog, promptDialog } from "./dialogs";
import { answerConfirm, answerPrompt } from "@/test-helpers/dialogs";

describe("confirmDialog", () => {
  it("resolves true on the confirm button and shows the message", async () => {
    const p = confirmDialog({ message: "Delete zone \"North\"?", confirmLabel: "Delete", destructive: true });
    expect(await answerConfirm(true)).toContain('Delete zone "North"?');
    await expect(p).resolves.toBe(true);
  });

  it("resolves false on Cancel", async () => {
    const p = confirmDialog({ message: "Sure?" });
    await answerConfirm(false);
    await expect(p).resolves.toBe(false);
  });

  it("resolves false on Escape, is a modal dialog, and styles a destructive action red", async () => {
    const p = confirmDialog({ message: "Remove it?", confirmLabel: "Remove", destructive: true });
    const button = await screen.findByTestId("confirm-dialog-confirm");
    expect(button.className).toMatch(/danger/);
    expect(button.closest('[role="dialog"]')?.getAttribute("aria-modal")).toBe("true");
    fireEvent.keyDown(document, { key: "Escape" });
    await expect(p).resolves.toBe(false);
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  });

  it("a non-destructive confirm is not red", async () => {
    const p = confirmDialog({ message: "Place it?", confirmLabel: "Place order" });
    const button = await screen.findByTestId("confirm-dialog-confirm");
    expect(button.className).not.toMatch(/danger/);
    await answerConfirm(true);
    await expect(p).resolves.toBe(true);
  });
});

describe("promptDialog", () => {
  it("resolves the typed value", async () => {
    const p = promptDialog({ message: "Link URL", defaultValue: "https://a.test" });
    await answerPrompt("https://b.test");
    await expect(p).resolves.toBe("https://b.test");
  });

  it("resolves null when dismissed", async () => {
    const p = promptDialog({ message: "Link URL" });
    await answerPrompt(null);
    await expect(p).resolves.toBeNull();
  });
});
