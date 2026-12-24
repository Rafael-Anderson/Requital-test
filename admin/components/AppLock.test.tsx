import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inTheApp, notInTheApp } from "@/lib/native-test";
import { ToastProvider } from "@/components/ui/Toast";
import { ApiError } from "@/lib/api";
import AppLock, { AppLockRow } from "./AppLock";

const confirmPassword = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (real) => ({ ApiError: (await real<typeof import("@/lib/api")>()).ApiError, confirmPassword }));
const auth = vi.hoisted(() => ({ user: { id: 1, name: "Ada" } as object | null, loading: false, logout: vi.fn() }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => auth }));

let phone: ReturnType<typeof inTheApp>;
const phoneIs = (on: boolean, locked: boolean, can = "yes") => phone.answer("RequitalShell.lockState", { can, on, locked });
const open = (what = <AppLock />) => render(<ToastProvider>{what}</ToastProvider>);
const lock = () => screen.queryByRole("dialog", { name: "Requital is locked" });

beforeEach(() => {
  vi.resetAllMocks();
  auth.user = { id: 1, name: "Ada" };
  auth.logout.mockResolvedValue(undefined);
  phone = inTheApp("1.1.0");
  phone.answer("RequitalShell.lockOpen", { result: "ok" });
});
afterEach(() => {
  cleanup();
  notInTheApp();
  localStorage.clear();
});

describe("the app's lock", () => {
  it("is off until somebody turns it on", async () => {
    phoneIs(false, false);
    open();
    await waitFor(() => expect(phone.calls).toContain("RequitalShell.lockState"));
    expect(lock()).toBeNull();
    expect(phone.calls).not.toContain("RequitalShell.lockOpen");
  });

  it("covers the page before the phone has answered, and opens with a fingerprint or face", async () => {
    localStorage.setItem("requital_lock", "1");
    phoneIs(true, true);
    open();
    expect(lock()).toBeVisible();
    await waitFor(() => expect(lock()).toBeNull());
    expect(phone.calls).toContain("RequitalShell.lockOpen");
  });

  it("falls back to the password, and stays shut for a wrong one", async () => {
    phoneIs(true, true);
    phone.answer("RequitalShell.lockOpen", { result: "locked" });
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many tries. Use your password");
    confirmPassword.mockRejectedValueOnce(new ApiError("That password is not right", 401));
    await userEvent.type(screen.getByLabelText("Your Requital password"), "wrong{Enter}");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("That password is not right"));
    expect(lock()).toBeVisible();
    confirmPassword.mockResolvedValueOnce(undefined);
    await userEvent.type(screen.getByLabelText("Your Requital password"), "{Enter}");
    await waitFor(() => expect(lock()).toBeNull());
    expect(phone.options("RequitalShell.lockOpen")).toEqual({ done: true });
  });

  it("locks again when the phone says so, and lets the person sign out", async () => {
    phoneIs(true, false);
    phone.answer("RequitalShell.lockOpen", { result: "cancel" });
    open();
    await waitFor(() => expect(lock()).toBeNull());
    act(() => void window.dispatchEvent(new CustomEvent("requital:lock")));
    expect(lock()).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(auth.logout).toHaveBeenCalledOnce();
  });

  it("does not cover the sign-in page", async () => {
    auth.user = null;
    phoneIs(true, true);
    open();
    await waitFor(() => expect(phone.options("RequitalShell.lockOpen")).toEqual({ done: true }));
    expect(lock()).toBeNull();
  });
});

describe("the switch", () => {
  it("turns on only after the phone knew the person", async () => {
    phoneIs(false, false);
    phone.answer("RequitalShell.lockSet", { result: "cancel" });
    open(<AppLockRow />);
    const box = await screen.findByRole("switch");
    await userEvent.click(box);
    expect(phone.options("RequitalShell.lockSet")).toMatchObject({ on: true });
    expect(box).not.toBeChecked();
    expect(localStorage.getItem("requital_lock")).toBeNull();
    phone.answer("RequitalShell.lockSet", { result: "ok" });
    phoneIs(true, false);
    await userEvent.click(box);
    await waitFor(() => expect(box).toBeChecked());
    expect(localStorage.getItem("requital_lock")).toBe("1");
  });

  it("is not offered on a phone without a reader, and cannot be turned on before one is set up", async () => {
    phoneIs(false, false, "none");
    open(<AppLockRow />);
    expect(await screen.findByRole("switch")).toBeDisabled();
    cleanup();
    phoneIs(false, false, "no");
    phone.calls.length = 0;
    open(<AppLockRow />);
    await waitFor(() => expect(phone.calls).toContain("RequitalShell.lockState"));
    expect(screen.queryByRole("switch")).toBeNull();
  });
});
