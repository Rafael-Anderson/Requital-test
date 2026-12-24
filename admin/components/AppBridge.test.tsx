import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inTheApp, notInTheApp } from "@/lib/native-test";
import LoadFailed from "@/components/ui/LoadFailed";
import AppBridge from "./AppBridge";
import RequireAuth from "./RequireAuth";

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), path: "/orders/5" }));
vi.mock("next/navigation", () => ({ useRouter: () => nav, usePathname: () => nav.path }));
const auth = vi.hoisted(() => ({ user: { id: 1, role: "admin" } as { id: number; role: string } | null, loading: false }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => auth }));
const reach = vi.hoisted(() => ({ now: "ok" }));
vi.mock("@/lib/connection", () => ({ checkReach: async () => reach.now }));

const at = (path: string) => {
  nav.path = path;
  window.history.replaceState(null, "", path);
};
let phone: ReturnType<typeof inTheApp>;
beforeEach(() => {
  auth.user = { id: 1, role: "admin" };
  auth.loading = false;
  reach.now = "ok";
  window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never;
  at("/orders/5");
  phone = inTheApp();
});
afterEach(() => {
  cleanup();
  notInTheApp();
  sessionStorage.clear();
  vi.clearAllMocks();
});

describe("Back on Android", () => {
  const back = (canGoBack = true) => act(() => phone.say("backButton", { canGoBack }));

  it("closes what lies on top first, then goes back, and leaves the app from home", async () => {
    const step = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    const closed = vi.fn();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closed();
    document.addEventListener("keydown", onKey);
    const { rerender } = render(<><AppBridge /><div role="dialog" /></>);
    await back();
    expect(closed).toHaveBeenCalledOnce();
    expect(step).not.toHaveBeenCalled();

    rerender(<AppBridge />);
    await back();
    expect(step).toHaveBeenCalledOnce();

    at("/");
    await back();
    expect(phone.calls).toContain("App.minimizeApp");
    expect(step).toHaveBeenCalledOnce();
    document.removeEventListener("keydown", onKey);
  });

  it("goes home when a link opened this page and there is nothing behind it", async () => {
    render(<AppBridge />);
    await back(false);
    expect(nav.replace).toHaveBeenCalledWith("/");
  });
});

describe("links", () => {
  it("open the order they name, and nothing that is not ours", async () => {
    render(<AppBridge />);
    act(() => phone.say("appUrlOpen", { url: "https://evil.example/orders/9" }));
    expect(nav.push).not.toHaveBeenCalled();
    act(() => phone.say("appUrlOpen", { url: "requital://orders/9" }));
    expect(nav.push).toHaveBeenCalledWith("/orders/9");
  });

  it("wait for the login, then open once", async () => {
    at("/orders/9");
    auth.user = null;
    const { rerender } = render(<RequireAuth>page</RequireAuth>);
    expect(nav.replace).toHaveBeenLastCalledWith("/login");
    at("/login");
    auth.user = { id: 1, role: "admin" };
    rerender(<RequireAuth>page</RequireAuth>);
    expect(nav.replace).toHaveBeenLastCalledWith("/orders/9");
  });

  it("in a browser go to the home page after login, as before", async () => {
    notInTheApp();
    at("/orders/9");
    auth.user = null;
    const { rerender, container } = render(<RequireAuth>page</RequireAuth>);
    expect(container.innerHTML).toBe("");
    at("/login");
    auth.user = { id: 1, role: "admin" };
    rerender(<RequireAuth>page</RequireAuth>);
    expect(nav.replace).toHaveBeenLastCalledWith("/");
  });
});

describe("the connection", () => {
  it("says so on the whole screen, lets the person read on, and recovers by itself", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const retry = vi.fn();
    render(<><AppBridge /><LoadFailed what="orders" onRetry={retry} /></>);
    reach.now = "offline";
    act(() => void window.dispatchEvent(new Event("offline")));
    expect(await screen.findByRole("heading", { name: "No connection" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Keep reading this page" }));
    expect(screen.queryByRole("heading", { name: "No connection" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("What you see may be out of date");
    expect(retry).not.toHaveBeenCalled();

    reach.now = "ok";
    await act(() => vi.advanceTimersByTimeAsync(3100));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(retry).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it("tells a server that is down from a phone without signal", async () => {
    render(<AppBridge />);
    reach.now = "server";
    act(() => void window.dispatchEvent(new Event("offline")));
    expect(await screen.findByRole("heading", { name: "Requital is not answering" })).toBeInTheDocument();
  });
});

it("shows nothing and listens to nothing in a browser", () => {
  notInTheApp();
  reach.now = "offline";
  const { container } = render(<AppBridge />);
  act(() => void window.dispatchEvent(new Event("offline")));
  expect(container.innerHTML).toBe("");
});

it("new shops are opened on the website, not in the app", () => {
  at("/signup");
  auth.user = null;
  render(<RequireAuth>page</RequireAuth>);
  expect(nav.replace).toHaveBeenCalledWith("/login");
});
