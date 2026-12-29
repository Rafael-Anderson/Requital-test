"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PlatformAuthProvider, usePlatformAuth } from "@/lib/platform-auth-context";
import RequirePlatformAuth from "@/components/RequirePlatformAuth";
import MapsWarning from "@/components/platform/MapsWarning";
import ConfirmItsYou from "@/components/platform/ConfirmItsYou";
import ScrollFade from "@/components/ui/ScrollFade";
import RequitalLogo from "@/components/brand/RequitalLogo";

const NAV = [
  { href: "/platform/shops", label: "Shops" },
  { href: "/platform/ready-to-sell", label: "Ready to sell" },
  { href: "/platform/unpaid-orders", label: "Unpaid orders" },
  { href: "/platform/billing", label: "Billing" },
  { href: "/platform/settings", label: "Settings" },
  { href: "/platform/scan-ai", label: "AI scans" },
  { href: "/platform/webhooks", label: "Webhooks" },
  { href: "/platform/health", label: "Health" },
  { href: "/platform/audit-log", label: "Audit log" },
  { href: "/platform/security", label: "Security" },
];

// Deliberately a completely different look from the merchant admin's TopBar
// (near-black #0A1618 with a mint accent, not the merchant's white/teal) — the scope explicitly asks
// for "no confusion about which you're in." AppChrome.tsx/RequireAuth.tsx
// both bypass entirely for any /platform/* pathname, so this is the only
// chrome that ever wraps these pages.
function PlatformChrome({ children }: { children: React.ReactNode }) {
  const { admin, logout } = usePlatformAuth();
  const pathname = usePathname();

  if (pathname === "/platform/login") return <>{children}</>;

  return (
    <div className="platform-page min-h-screen bg-platform-bg text-slate-100">
      <div className="border-b border-amber-500/30 bg-amber-500 px-4 py-1.5 text-center text-xs max-md:text-sm font-bold tracking-wide text-black md:px-6">
        PLATFORM ADMIN: this manages every shop on Requital, not one shop&apos;s own settings
      </div>
      {/* Below lg the nav gets its own full-width row that scrolls sideways
          inside a ScrollFade (the admin's one sideways-scroll primitive), so
          the header never makes the page wider than the viewport. From lg up
          it is the single row it always was. */}
      <header className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-b border-slate-800 px-4 py-3 md:px-8 lg:flex-nowrap lg:py-4">
        <Link href="/platform/shops" className="flex shrink-0 items-center gap-2.5" aria-label="Requital Platform home">
          <RequitalLogo variant="wordmark-r" tone="dark" title="" className="h-5 w-auto" />
          <span className="rounded border border-platform-accent/40 px-1.5 py-0.5 text-[11px] max-md:text-xs font-bold uppercase tracking-wider text-platform-accent">
            Platform
          </span>
        </Link>
        <div className="order-3 w-full min-w-0 lg:order-none lg:w-auto lg:flex-1">
          <ScrollFade activeSelector="[aria-current='page']">
            <nav aria-label="Platform" className="flex w-max items-center gap-6 py-1 max-md:grid max-md:w-full max-md:grid-cols-3 max-md:gap-1">
              {NAV.map((item) => {
                const active = pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`whitespace-nowrap text-sm font-semibold transition-colors max-md:flex max-md:items-center max-md:justify-center max-md:whitespace-normal max-md:rounded-xl max-md:text-center ${
                      active ? "text-platform-accent" : "text-slate-400 hover:text-slate-100"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </ScrollFade>
        </div>
        <div className="flex min-w-0 shrink items-center gap-3 text-sm text-slate-400 lg:shrink-0">
          {admin && (
            <span className="max-w-[40vw] truncate max-md:hidden lg:max-w-[14rem]" title={admin.name}>
              {admin.name}
            </span>
          )}
          <button
            onClick={logout}
            className="shrink-0 whitespace-nowrap rounded-md border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
          >
            Log out
          </button>
        </div>
      </header>
      {pathname !== "/platform/health" && <MapsWarning />}
      <main className="mx-auto max-w-[1400px] px-4 py-6 md:px-8 md:py-8">{children}</main>
      <ConfirmItsYou />
    </div>
  );
}

export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  return (
    <PlatformAuthProvider>
      <RequirePlatformAuth>
        <PlatformChrome>{children}</PlatformChrome>
      </RequirePlatformAuth>
    </PlatformAuthProvider>
  );
}
