"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { getShopBasics, storefrontUrlFor } from "@/lib/api";
import UserMenu from "./UserMenu";
import PhoneTopBar from "@/components/phone/PhoneTopBar";
import RequitalLogo from "@/components/brand/RequitalLogo";

// Hidden on /login and /signup by RequireAuth not rendering children there —
// this only ever mounts once a session exists.
export default function TopBar() {
  const { user } = useAuth();
  // Fetched once per session (TopBar lives in the root layout and doesn't
  // remount on navigation) — a merchant flipping the publish toggle just
  // needs a refresh to see this update, same tradeoff as elsewhere in the
  // app with no live shop-state sync.
  const [storeUrl, setStoreUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    getShopBasics()
      .then((shop) => setStoreUrl(shop.published ? storefrontUrlFor(shop) : null))
      .catch(() => setStoreUrl(null));
  }, [user]);

  // Below md the bar stays pinned while the page scrolls (a phone has no other
  // way back to the menu), and publishes its height as --topbar-h so a page's
  // own sticky element (the product wizard's stepper) can sit beneath it. From
  // md up it is a plain static block exactly as before: the md: resets restore
  // position, top and z-index, and the variable is removed.
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const root = document.documentElement;
    const sync = () => {
      if (getComputedStyle(el).position === "sticky") root.style.setProperty("--topbar-h", `${el.offsetHeight}px`);
      else root.style.removeProperty("--topbar-h");
    };
    sync();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    ro?.observe(el);
    window.addEventListener("resize", sync);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", sync);
      root.style.removeProperty("--topbar-h");
    };
  }, [user]);

  if (!user) return null;

  return (
    <div
      ref={barRef}
      className="sticky top-0 z-30 md:static md:top-auto md:z-auto flex items-center justify-between gap-3 border-b border-border bg-surface max-md:block max-md:pt-[env(safe-area-inset-top)] md:px-10 md:py-4 text-sm dark:border-white/10 dark:bg-zinc-950"
    >
      <PhoneTopBar storeUrl={storeUrl} />
      <Link href="/" className="flex shrink-0 items-center max-md:hidden" aria-label="Requital home">
        <RequitalLogo variant="wordmark-r" title="" className="h-6 w-auto" />
      </Link>
      <div className="flex items-center gap-5 max-md:hidden">
        {storeUrl && (
          <a
            href={storeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-surface px-3.5 py-2 text-[13.5px] font-semibold text-text-primary transition-colors hover:border-accent-mid hover:bg-accent-tint hover:text-accent-text dark:border-white/15 dark:bg-transparent dark:text-zinc-200 dark:hover:bg-white/10"
          >
            View store
            <ExternalLink className="size-3.5" />
          </a>
        )}
        <div className="h-[22px] w-px bg-border dark:bg-white/10" aria-hidden="true" />
        <UserMenu />
      </div>
    </div>
  );
}
