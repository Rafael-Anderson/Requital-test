"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { CloudOff, ServerOff } from "lucide-react";
import { API_URL, onNoAnswer } from "@/lib/api";
import { homeFor } from "@/lib/access";
import { useAuth } from "@/lib/auth-context";
import { checkReach, type Reach } from "@/lib/connection";
import { appPlatform, appVersion, BACK_ONLINE, LINK_OPENED, alertListen, leaveApp, linkPath, onPhone, onPhoneDark, onShell, openStart, phoneIsDark, tellLook } from "@/lib/native";
import AppLock from "@/components/AppLock";
import { keepAlerts } from "@/lib/alerts";
import { ORDERS_CHANGED } from "@/lib/order-view";
import { useIsApp } from "@/lib/useIsApp";

const RETRY_MS = 3000;
const VERSION_EVERY_MS = 15 * 60_000;
// What closes on Escape: windows, sheets, menus and lists that lie on top of the page.
const ON_TOP = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]';

const RIDER = /^\/deliveries(?=[/?]|$)/;

const here = () => window.location.pathname + window.location.search;

/** Everything a phone app does that a web page does not. Renders nothing in a browser. */
export default function AppBridge() {
  return useIsApp() ? (
    <>
      <Phone />
      <AppLock />
    </>
  ) : null;
}

function Phone() {
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [reach, setReach] = useState<Reach>("ok");
  // The person chose to read on without a connection.
  const [reading, setReading] = useState(false);
  // A rider works on without a connection: their screens say so themselves.
  const riding = !!user && RIDER.test(pathname);
  const covered = reach !== "ok" && !reading && !riding;

  const now = useRef({ user, covered });
  useEffect(() => {
    now.current = { user, covered };
  });

  // --- light and dark ---
  useEffect(() => {
    const root = document.documentElement;
    const tell = () => void tellLook(root.classList.contains("dark"));
    const follow = () => {
      let chosen: string | null = null;
      try {
        chosen = localStorage.getItem("requital_theme");
      } catch {
        // Nothing chosen: follow the phone.
      }
      if (!chosen) root.classList.toggle("dark", phoneIsDark());
    };
    const watch = new MutationObserver(tell);
    watch.observe(root, { attributes: true, attributeFilter: ["class"] });
    const stop = onPhoneDark(follow);
    tell();
    return () => {
      watch.disconnect();
      stop();
    };
  }, []);

  // --- Android's Back ---
  useEffect(
    () =>
      onPhone("backButton", ({ canGoBack }) => {
        if (now.current.covered || document.querySelector("[data-app-lock]")) return void leaveApp();
        if ([...document.querySelectorAll<HTMLElement>(ON_TOP)].some((el) => el.checkVisibility?.() ?? true)) {
          (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
          return;
        }
        const path = window.location.pathname;
        const home = now.current.user ? homeFor(now.current.user) : "/login";
        if (path === home) void leaveApp();
        else if (canGoBack) window.history.back();
        else router.replace(home);
      }),
    [router],
  );

  // --- a link tapped in a message or an email ---
  useEffect(
    () =>
      onPhone("appUrlOpen", ({ url }) => {
        const path = url && linkPath(url, window.location.origin);
        if (!path) return;
        // The rider's screens are all here already: opening one needs no connection.
        if (RIDER.test(window.location.pathname) && RIDER.test(path)) window.history.pushState(null, "", path);
        else router.push(path);
        setTimeout(() => window.dispatchEvent(new Event(LINK_OPENED)), 0);
      }),
    [router],
  );

  // --- alerts: an open app shows new orders itself, so the phone does not ring twice ---
  const signedIn = !!user;
  useEffect(() => {
    if (!signedIn) return;
    void alertListen(true);
    void keepAlerts().catch(() => undefined);
    const stop = onShell("requital:alert", () => window.dispatchEvent(new Event(ORDERS_CHANGED)));
    return () => {
      stop();
      void alertListen(false);
    };
  }, [signedIn]);

  // --- the connection ---
  const checking = useRef<Promise<void> | null>(null);
  const check = useCallback((sure = false) => {
    checking.current ??= (async () => {
      let next = await checkReach();
      // One lost answer is not a lost connection.
      if (next !== "ok" && !sure) {
        await new Promise((r) => setTimeout(r, 1200));
        next = await checkReach();
      }
      setReach(next);
    })().finally(() => {
      checking.current = null;
    });
    return checking.current;
  }, []);

  useEffect(() => {
    const lost = () => void check(true);
    const maybe = () => void check();
    window.addEventListener("offline", lost);
    window.addEventListener("online", maybe);
    const stop = [onNoAnswer(maybe), onPhone("resume", maybe)];
    return () => {
      window.removeEventListener("offline", lost);
      window.removeEventListener("online", maybe);
      stop.forEach((s) => s());
    };
  }, [check]);

  useEffect(() => {
    if (reach === "ok") return;
    const timer = setInterval(() => void check(true), RETRY_MS);
    return () => {
      clearInterval(timer);
      setReading(false);
      window.dispatchEvent(new Event(BACK_ONLINE));
    };
    // "offline" turning into "server" is still the same wait.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reach === "ok", check]);

  // --- too old? asked again when the app comes back after a while ---
  useEffect(() => {
    let last = Date.now();
    return onPhone("resume", async () => {
      if (Date.now() - last < VERSION_EVERY_MS) return;
      last = Date.now();
      const answer = await fetch(`${API_URL}/app/version?platform=${appPlatform()}&version=${appVersion()}`, { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<{ supported?: boolean }>) : null))
        .catch(() => null);
      if (answer?.supported === false) void openStart("update", here());
    });
  }, []);

  if (reach === "ok" || riding) return null;
  const Icon = reach === "offline" ? CloudOff : ServerOff;

  if (reading) {
    return (
      <div role="status" className="fixed inset-x-3 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-[110] flex min-h-12 items-center gap-3 rounded-[18px] bg-brand-ink px-4 py-2.5 text-sm font-semibold text-white dark:border dark:border-white/15">
        <Icon className="size-5 shrink-0 text-brand-mint" aria-hidden />
        <span>{reach === "offline" ? "No connection." : "Requital is not answering."} What you see may be out of date.</span>
      </div>
    );
  }
  return (
    <div role="alert" className="fixed inset-0 z-[120] flex flex-col bg-surface px-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-[calc(1.5rem+env(safe-area-inset-top))] dark:bg-zinc-950">
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col items-center justify-center text-center">
        <span className="flex size-[72px] items-center justify-center rounded-[22px] bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-accent-mid">
          <Icon className="size-9" strokeWidth={1.8} aria-hidden />
        </span>
        <h1 className="mt-6 text-2xl font-bold text-text-primary dark:text-white">{reach === "offline" ? "No connection" : "Requital is not answering"}</h1>
        <p className="mt-2 text-base text-text-secondary dark:text-zinc-400">
          {reach === "offline"
            ? "Check your Wi-Fi or mobile data. This page carries on by itself as soon as you are back online."
            : "This is on our side and usually takes a minute or two. This page carries on by itself."}
        </p>
      </div>
      <div className="mx-auto flex w-full max-w-sm flex-col gap-3">
        <button type="button" onClick={() => void check(true)} className="min-h-14 w-full rounded-[18px] bg-accent text-base font-bold text-white active:opacity-80">
          Try again
        </button>
        {user && pathname !== "/login" && (
          <button
            type="button"
            onClick={() => setReading(true)}
            className="min-h-14 w-full rounded-[18px] border border-border text-base font-bold text-text-primary active:opacity-80 dark:border-white/15 dark:text-white"
          >
            Keep reading this page
          </button>
        )}
      </div>
    </div>
  );
}
