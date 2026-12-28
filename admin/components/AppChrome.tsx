"use client";

import { usePathname } from "next/navigation";
import { RIDER_HOME } from "@/lib/access";
import TopBar from "@/components/TopBar";
import BillingBanner from "@/components/billing/BillingBanner";
import CountryBanner from "@/components/CountryBanner";
import EmailVerificationBanner from "@/components/EmailVerificationBanner";
import ImpersonationBanner from "@/components/ImpersonationBanner";
import NewOrderBanner from "@/components/NewOrderBanner";
import RiderAlerts from "@/components/riders/RiderAlerts";
import NoticeLine from "@/components/phone/NoticeLine";
import StaffBar from "@/components/phone/StaffBar";
import CommandPalette from "@/components/CommandPalette";

// Full-viewport routes (currently just the theme builder's three-panel
// editor) skip TopBar/banners/CommandPalette and the standard `p-6` <main>
// padding entirely. There's no route-group escape hatch for this in the App
// Router today — every route, including every pre-auth screen, renders
// through the same root layout — so a full route-group restructuring (move
// every existing route under a new `(shell)` group) would be a large,
// risky, out-of-proportion change for one new route. This pathname-
// conditional wrapper is the small alternative, and is consistent with this
// app's existing pathname-conditional chrome (TopBar itself self-hides via
// `if (!user) return null`; RequireAuth branches on a hardcoded
// PUBLIC_PATHS list) rather than a new mechanism.
const FULL_BLEED_PATTERN = /^\/theme\/[^/]+\/builder(\/|$)/;

export default function AppChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isFullBleed = FULL_BLEED_PATTERN.test(pathname);
  // /platform/* renders its own completely separate chrome (see
  // app/platform/layout.tsx) — the merchant TopBar/banners/CommandPalette
  // must never appear there, same reasoning as the full-bleed bypass above.
  const isPlatformPath = pathname.startsWith("/platform");
  // The driver's magic-link page renders bare: no merchant chrome.
  const isDriverPath = pathname.startsWith("/driver/");

  // The rider interface has its own bars; the merchant menu never shows there.
  const isRiderPath = pathname === RIDER_HOME || pathname.startsWith(`${RIDER_HOME}/`);

  // The till fills the screen and has its own bar.
  const isTillPath = pathname === "/pos" || pathname.startsWith("/pos/");

  if (isTillPath || isFullBleed || isPlatformPath || isDriverPath || isRiderPath) {
    return <>{children}</>;
  }

  return (
    <>
      <ImpersonationBanner />
      <TopBar />
      <NoticeLine />
      <EmailVerificationBanner />
      <BillingBanner />
      <CountryBanner />
      <NewOrderBanner />
      <RiderAlerts />
      <CommandPalette />
      {/* Side padding is 16px below md (a 390px phone otherwise got a 294px
          column) and the original 48px from md up. 1600px/48px-side/28px-top content wrapper from the 2026-08 admin
          redesign — applied once here rather than per-page, since every page
          renders through this shared chrome (see "Pages" in
          .claude/rules/admin-ui.md, which still governs which PageShell variant a page
          itself picks inside this wrapper). */}
      <main className="mx-auto max-w-[1600px] px-4 pt-7 pb-16 max-md:pt-4 max-md:pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:px-12">{children}</main>
      <StaffBar />
    </>
  );
}
