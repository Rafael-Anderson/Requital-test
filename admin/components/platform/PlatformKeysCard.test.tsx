import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToastProvider } from "@/components/ui/Toast";
import PlatformKeysCard, { sourceLabel } from "./PlatformKeysCard";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

vi.mock("@/lib/platform-api", async (orig) => {
  const real = await orig<typeof import("@/lib/platform-api")>();
  return {
    PlatformApiError: real.PlatformApiError,
    listPlatformKeys: vi.fn(),
    setPlatformKey: vi.fn(),
    clearPlatformKey: vi.fn(),
    testPlatformKey: vi.fn(),
  };
});
import { PlatformApiError, clearPlatformKey, listPlatformKeys, setPlatformKey, type PlatformKeyStatus } from "@/lib/platform-api";

const key = (over: Partial<PlatformKeyStatus>): PlatformKeyStatus => ({
  name: "TABBY_SECRET_KEY",
  group: "Payment fallbacks",
  description: "Platform Tabby secret key.",
  editable: true,
  secret: true,
  source: "none",
  updatedAt: null,
  updatedBy: null,
  test: null,
  ...over,
});

function renderCard() {
  return render(
    <ToastProvider>
      <PlatformKeysCard />
    </ToastProvider>,
  );
}

describe("PlatformKeysCard", () => {
  it("labels where each value comes from", () => {
    expect(sourceLabel({ source: "platform", editable: true })).toBe("Configured via Platform settings");
    expect(sourceLabel({ source: "env", editable: true })).toBe("Configured via server .env");
    expect(sourceLabel({ source: "none", editable: true })).toBe("Not configured");
  });

  it("shows the WhatsApp alerts banner, status, last change and Server only rows", async () => {
    vi.mocked(listPlatformKeys).mockResolvedValue({
      merchantWhatsAppAlertsConfigured: false,
      keys: [
        key({ source: "platform", updatedAt: "2026-11-29T10:00:00Z", updatedBy: "Ops Admin" }),
        key({ name: "CREDENTIAL_ENCRYPTION_KEY", group: "Server only", editable: false, source: "env" }),
      ],
    });
    renderCard();
    expect(await screen.findByText("Merchant WhatsApp alerts are off; alerts go by email.")).toBeTruthy();
    expect(screen.getByText("Configured via Platform settings")).toBeTruthy();
    expect(screen.getByText(/by Ops Admin/)).toBeTruthy();
    // The group heading and the row's read-only label.
    expect(screen.getAllByText("Server only")).toHaveLength(2);
    // Only the editable key has Replace / Clear.
    expect(screen.getAllByRole("button", { name: /Replace/ })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Clear platform value" })).toHaveLength(1);
  });

  it("hides the banner when platform WhatsApp is set up", async () => {
    vi.mocked(listPlatformKeys).mockResolvedValue({ merchantWhatsAppAlertsConfigured: true, keys: [key({})] });
    renderCard();
    await screen.findByText("TABBY_SECRET_KEY");
    expect(screen.queryByText(/alerts go by email/)).toBeNull();
  });

  it("replace uses a write-only field, sends the code, and shows server field errors inline", async () => {
    vi.mocked(listPlatformKeys).mockResolvedValue({ merchantWhatsAppAlertsConfigured: true, keys: [key({})] });
    vi.mocked(setPlatformKey).mockRejectedValueOnce(
      new PlatformApiError("This looks like a URL.", 400, undefined, { value: "This looks like a URL. Paste the key itself, not a link." }),
    );
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: /Replace/ }));
    const valueInput = screen.getByLabelText("New value") as HTMLInputElement;
    expect(valueInput.type).toBe("password");
    expect(valueInput.value).toBe("");
    fireEvent.change(valueInput, { target: { value: "https://example.com/hook" } });
    fireEvent.change(screen.getByLabelText("Two-factor code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("This looks like a URL. Paste the key itself, not a link.")).toBeTruthy();
    expect(setPlatformKey).toHaveBeenCalledWith("TABBY_SECRET_KEY", "https://example.com/hook", "123456");
  });

  it("asks for a code before saving or clearing", async () => {
    vi.mocked(listPlatformKeys).mockResolvedValue({ merchantWhatsAppAlertsConfigured: true, keys: [key({ source: "platform" })] });
    vi.mocked(clearPlatformKey).mockResolvedValue({ success: true });
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: "Clear platform value" }));
    expect(screen.getByText(/server .env has a value for this key/)).toBeTruthy();
    const confirm = screen.getAllByRole("button", { name: "Clear platform value" }).at(-1)!;
    fireEvent.click(confirm);
    expect(await screen.findByText("Enter a code from your authenticator app.")).toBeTruthy();
    expect(clearPlatformKey).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Two-factor code"), { target: { value: "654321" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(clearPlatformKey).toHaveBeenCalledWith("TABBY_SECRET_KEY", "654321"));
  });

  it("makes a notification key in the browser and saves it only with a code", async () => {
    vi.mocked(listPlatformKeys).mockResolvedValue({ merchantWhatsAppAlertsConfigured: true, keys: [key({ name: "WEB_PUSH_PRIVATE_KEY", group: "Phone notifications" })] });
    vi.mocked(setPlatformKey).mockResolvedValue(undefined as never);
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: /Replace/ }));
    fireEvent.click(screen.getByRole("button", { name: "Make a key" }));
    // 32 bytes, base64url: what the server's VAPID check wants.
    await waitFor(() => expect((screen.getByLabelText("New value") as HTMLInputElement).value).toMatch(/^[\w-]{43}$/));
    expect(setPlatformKey).not.toHaveBeenCalled();
    const made = (screen.getByLabelText("New value") as HTMLInputElement).value;
    fireEvent.change(screen.getByLabelText("Two-factor code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(setPlatformKey).toHaveBeenCalledWith("WEB_PUSH_PRIVATE_KEY", made, "123456"));
  });
});
