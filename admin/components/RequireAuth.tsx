"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { canOpen, homeFor } from "@/lib/access";
import ShopClosed from "@/components/billing/ShopClosed";
import AppLoading from "@/components/AppLoading";
import { isBillingLocked } from "@/lib/billing";
import { isApp, rememberPlace, takePlace } from "@/lib/native";
import { forgetImpersonatingShop, getRememberedImpersonatingShopId } from "@/lib/impersonation";

// Routes reachable without a session — everything else redirects to /login.
// This is a UX convenience only: every real protection is enforced
// server-side by AuthGuard regardless of what this component does.
//
// Login/signup bounce an already-authenticated visitor straight to "/" (the
// original behavior). The other three don't: a verify-email or
// reset-password link can land on a browser that's already logged in (e.g.
// clicked right after signup, same session) — bouncing away before the
// visitor can act on the link would break exactly that case.
const GUEST_ONLY_PATHS = ["/login", "/signup"];
const PUBLIC_PATHS = [
  ...GUEST_ONLY_PATHS,
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/accept-invite",
  // No session exists by the time this renders (that's the whole point) —
  // see lib/impersonation.ts.
  "/impersonation-ended",
  // Public pages linked from the Shopify App Store listing and the embedded
  // Shopify app; readable with or without a session.
  "/legal/privacy",
  "/support",
];

export default function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  // /platform/* is a completely separate access tier with its own
  // RequirePlatformAuth guard (mounted in app/platform/layout.tsx) — this
  // merchant guard must never redirect a platform-admin visitor to /login
  // just because no merchant session exists. Same pathname-conditional
  // bypass shape AppChrome.tsx already uses for its own full-bleed routes.
  const isPlatformPath = pathname.startsWith("/platform");
  // /driver/<token> is the delivery driver's magic-link page: no account, no
  // session, its own token in the URL. Never redirect it to /login.
  const isDriverPath = pathname.startsWith("/driver/");
  const isPublicPath = PUBLIC_PATHS.includes(pathname);
  const isGuestOnlyPath = GUEST_ONLY_PATHS.includes(pathname);
  // Setting up a required second factor is the one settings page a rider sees.
  const mustEnrolHere = !!user?.twoFactor?.enrollmentRequired && pathname === "/settings/security";
  const blocked = !!user && !isPublicPath && !mustEnrolHere && !canOpen(user, pathname);

  useEffect(() => {
    if (loading || isPlatformPath || isDriverPath) return;
    if (!user && !isPublicPath) {
      // A dead impersonation token (1h expiry, non-refreshable — see
      // AuthService.issueImpersonationTokenForShop) reaches here the same
      // way any other 401 does: apiFetch clears tokens and AuthProvider's
      // onUnauthorized flips `user` to null. Route that case to a real
      // explanation instead of dumping the platform admin at a merchant
      // login screen they have no password for.
      const impersonatedShopId = getRememberedImpersonatingShopId();
      if (impersonatedShopId) {
        forgetImpersonatingShop();
        router.replace(`/impersonation-ended?shopId=${impersonatedShopId}`);
        return;
      }
      // In the phone app the link somebody tapped waits until they have signed in.
      if (isApp() && pathname !== "/") rememberPlace(window.location.pathname + window.location.search);
      router.replace("/login");
    }
    // New shops are opened on the website: the app is for people who have an account.
    if (!user && pathname === "/signup" && isApp()) router.replace("/login");
    if (user && isGuestOnlyPath) router.replace((isApp() && takePlace()) || homeFor(user));
    // The shop requires two-factor and this user has none: the API refuses every
    // other route, so send them to the one page that can fix it.
    if (user?.twoFactor?.enrollmentRequired && pathname !== "/settings/security") {
      router.replace("/settings/security");
      return;
    }
    // A page this account has no use for: back to its own home. The API refuses
    // it too; this only saves the person a screen of errors.
    if (blocked) router.replace(homeFor(user!));
  }, [loading, user, isPublicPath, isGuestOnlyPath, isPlatformPath, isDriverPath, blocked, pathname, router]);

  if (isPlatformPath || isDriverPath) return <>{children}</>;
  if (loading) return <AppLoading />;
  if (!user && !isPublicPath) return <AppLoading />;
  if (user && isGuestOnlyPath) return <AppLoading />;
  if (blocked) return null;
  // The shop is offline for its Requital plan. The API refuses every other page.
  if (user && !isPublicPath && !mustEnrolHere && isBillingLocked(user)) return <ShopClosed />;
  return <>{children}</>;
}
