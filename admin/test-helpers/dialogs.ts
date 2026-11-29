// Test helpers for lib/dialogs.tsx: answer the in-app confirm / prompt the way a
// person would (click its buttons), and return what it asked.
import { expect } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";

async function openDialog(testId: string): Promise<HTMLElement> {
  const button = await screen.findByTestId(testId);
  const dialog = button.closest<HTMLElement>('[role="dialog"]');
  if (!dialog) throw new Error("dialog not found");
  return dialog;
}

async function gone(dialog: HTMLElement) {
  await waitFor(() => expect(dialog.isConnected).toBe(false));
}

// Presses the confirm button (ok = true) or Cancel (ok = false); returns the dialog's text.
export async function answerConfirm(ok: boolean): Promise<string> {
  const dialog = await openDialog("confirm-dialog-confirm");
  const text = dialog.textContent ?? "";
  fireEvent.click(ok ? within(dialog).getByTestId("confirm-dialog-confirm") : within(dialog).getByRole("button", { name: "Cancel" }));
  await gone(dialog);
  return text;
}

// Types `value` and submits, or dismisses with Cancel when value is null.
export async function answerPrompt(value: string | null): Promise<string> {
  const dialog = await openDialog("prompt-dialog-submit");
  const text = dialog.textContent ?? "";
  if (value === null) {
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  } else {
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value } });
    fireEvent.click(within(dialog).getByTestId("prompt-dialog-submit"));
  }
  await gone(dialog);
  return text;
}
