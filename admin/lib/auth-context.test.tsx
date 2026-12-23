import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({
  me: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  onUnauthorized: vi.fn(() => () => {}),
  forgetShopBasics: vi.fn(),
}));
vi.mock("./api", () => api);
const reset = vi.hoisted(() => vi.fn());
const page = vi.hoisted(() => ({ openPage: vi.fn(), reloadPage: vi.fn() }));
vi.mock("./page-load", () => page);
vi.mock("./useChannelAvailability", () => ({ resetChannelAvailabilityCache: reset }));

import { AuthProvider, useAuth } from "./auth-context";

function Probe() {
  const { user, login, logout } = useAuth();
  return (
    <div>
      <span>{user ? `user:${user.email}` : "anon"}</span>
      <button onClick={() => void login("a@b.c", "pw")}>login</button>
      <button onClick={() => void logout()}>logout</button>
    </div>
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
});

// The marketplace availability answer is cached for a minute at module level.
// It must not outlive the identity it was fetched for.
describe("AuthProvider drops the shared marketplace-availability cache on identity change", () => {
  it("on login", async () => {
    const user = userEvent.setup();
    api.me.mockRejectedValue(new Error("401"));
    api.login.mockResolvedValue({ user: { id: 1, email: "a@b.c", role: "admin" } });
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await screen.findByText("anon");
    reset.mockClear();
    await user.click(screen.getByText("login"));
    await screen.findByText("user:a@b.c");
    expect(reset).toHaveBeenCalled();
  });
});

const show = () =>
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );

// One phone, several people: nothing of the first may be left for the second.
describe("handing the phone to somebody else", () => {
  const ana = { id: 1, email: "ana@b.c", role: "admin" };

  function fakePhone() {
    const unsubscribe = vi.fn().mockResolvedValue(true);
    const close = vi.fn();
    const reg = { getNotifications: async () => [{ close }], pushManager: { getSubscription: async () => ({ unsubscribe }) } };
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistrations: async () => [reg] } });
    return { unsubscribe, close };
  }
  afterEach(() => {
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  });

  it("signing out clears storage and notifications and loads a fresh login page", async () => {
    const phone = fakePhone();
    api.me.mockResolvedValue(ana);
    api.logout.mockResolvedValue(undefined);
    show();
    await screen.findByText("user:ana@b.c");
    localStorage.setItem("some_draft", "x");
    localStorage.setItem("requital_theme", "dark");
    sessionStorage.setItem("filter", "x");
    await userEvent.click(screen.getByText("logout"));
    await waitFor(() => expect(page.openPage).toHaveBeenCalledWith("/login"));
    expect(Object.keys(localStorage)).toEqual(["requital_theme"]);
    expect(sessionStorage.length).toBe(0);
    expect(phone.unsubscribe).toHaveBeenCalled();
    expect(phone.close).toHaveBeenCalled();
  });

  it("keeps everything when the server never heard the sign-out", async () => {
    api.me.mockResolvedValue(ana);
    api.logout.mockRejectedValue(new Error("offline"));
    let failed: unknown;
    function Out() {
      const { logout } = useAuth();
      return <button onClick={() => void logout().catch((e) => (failed = e))}>out</button>;
    }
    render(
      <AuthProvider>
        <Probe />
        <Out />
      </AuthProvider>,
    );
    await screen.findByText("user:ana@b.c");
    await userEvent.click(screen.getByText("out"));
    await waitFor(() => expect(failed).toBeDefined());
    expect(localStorage.getItem("requital_last_user")).toBe("1");
    expect(page.openPage).not.toHaveBeenCalled();
  });

  it("a different person after an expired session starts from a clean page, in their own interface", async () => {
    const phone = fakePhone();
    localStorage.setItem("requital_last_user", "1");
    localStorage.setItem("some_draft", "x");
    api.me.mockRejectedValue(new Error("401"));
    api.login.mockResolvedValue({ user: { id: 2, email: "r@b.c", role: "rider" } });
    show();
    await screen.findByText("anon");
    await userEvent.click(screen.getByText("login"));
    await waitFor(() => expect(page.openPage).toHaveBeenCalledWith("/deliveries"));
    expect(localStorage.getItem("some_draft")).toBeNull();
    expect(phone.unsubscribe).toHaveBeenCalled();
    expect(screen.getByText("anon")).toBeInTheDocument();
  });

  it("the same person signing in again keeps their choices", async () => {
    localStorage.setItem("requital_last_user", "1");
    localStorage.setItem("some_draft", "x");
    api.me.mockRejectedValue(new Error("401"));
    api.login.mockResolvedValue({ user: ana });
    show();
    await screen.findByText("anon");
    await userEvent.click(screen.getByText("login"));
    await screen.findByText("user:ana@b.c");
    expect(localStorage.getItem("some_draft")).toBe("x");
    expect(page.openPage).not.toHaveBeenCalled();
  });

  it("reloads a second tab, and a page brought back by the Back button", async () => {
    api.me.mockResolvedValue(ana);
    show();
    await screen.findByText("user:ana@b.c");
    window.dispatchEvent(new StorageEvent("storage", { key: "requital_last_user" }));
    expect(page.reloadPage).not.toHaveBeenCalled();
    localStorage.setItem("requital_last_user", "2");
    window.dispatchEvent(new StorageEvent("storage", { key: "requital_last_user" }));
    expect(page.reloadPage).toHaveBeenCalledTimes(1);
    const back = new Event("pageshow");
    Object.defineProperty(back, "persisted", { value: true });
    window.dispatchEvent(back);
    expect(page.reloadPage).toHaveBeenCalledTimes(2);
  });
});
