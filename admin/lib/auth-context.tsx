"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import * as api from "./api";
import type { AuthUser } from "./types";
import { resetChannelAvailabilityCache } from "./useChannelAvailability";
import { forgetImpersonatingShop, rememberImpersonatingShop } from "./impersonation";
import { homeFor } from "./access";
import { forgetPerson } from "./push";
import { forgetSteps } from "./rider-queue";
import { isApp, openStart } from "./native";
import { allowRider, forgetRider, openedSaved, savedRider } from "./saved-rider";
import { openPage, reloadPage } from "./page-load";

// Who used this browser last, by account id only.
const LAST_USER = "requital_last_user";
const lastUser = () => {
  try {
    return localStorage.getItem(LAST_USER);
  } catch {
    return null;
  }
};

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  // Resolves to a pending token when the account has two-factor on (no session
  // exists yet: finish with completeMfa), otherwise to null once signed in.
  // `identifier` is an email or a phone; a phone with accounts at several shops
  // resolves to the list to choose from (call again with the chosen shopId).
  login: (
    identifier: string,
    password: string,
    shopId?: number,
  ) => Promise<{ mfaToken: string } | { shops: api.LoginShop[] } | null>;
  completeMfa: (mfaToken: string, code: string) => Promise<void>;
  // Re-reads GET /auth/me (for example after enrolling in two-factor).
  refreshUser: () => Promise<void>;
  // Resolves with the raw signup response (not just void) so the signup
  // page can surface devVerificationLink — the dev-only stand-in for a real
  // verification email, see backend/src/common/email.ts.
  signup: (data: {
    name: string;
    email: string;
    password: string;
    shopName: string;
    subdomain: string;
    phone?: string;
    businessType?: string;
    trn?: string;
    websiteUrl?: string;
    address?: string;
    operatingModel?: string[];
    branchCount?: string;
    country?: string;
    productEditorMode?: "simple" | "advanced";
  }) => Promise<{ devVerificationLink?: string }>;
  acceptInvite: (data: { token: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUserState] = useState<AuthUser | null>(null);
  // Every identity change (login, logout, expiry, impersonation) also drops the
  // shared marketplace-availability answer, so one shop's "feature on" is never
  // shown to the next session in this tab.
  const setUser = useCallback((u: AuthUser | null) => {
    resetChannelAvailabilityCache();
    api.forgetShopBasics();
    setUserState(u);
  }, []);
  // Starts true so RequireAuth doesn't redirect to /login before the
  // httpOnly session cookie (if any) has had a chance to be validated
  // against /auth/me.
  const [loading, setLoading] = useState(true);

  // Session-cookie migration (security audit finding #1), phase 2 — no
  // client-readable token to gate this on anymore, so /auth/me is always
  // called on mount; the cookie rides automatically and a logged-out call
  // just 401s fast (same pattern as the platform tier's own bootstrap, see
  // platform-auth-context.tsx).
  useEffect(() => {
    // The app was opened with no signal: a rider starts with what was last saved, and the
    // answer below decides as soon as there is one.
    let answered = false;
    const saved = openedSaved()
      ? savedRider().then((s) => {
          if (!s) return false;
          if (!answered) {
            setUser(s.user);
            setLoading(false);
          }
          return true;
        })
      : Promise.resolve(false);
    api
      .me()
      // A dead access cookie still gets one silent-refresh attempt inside
      // api.me() itself (apiFetch's 401 handling) before this ever rejects —
      // reaching .catch() here means the refresh cookie is gone/expired too.
      .then((me) => {
        answered = true;
        setUser(me);
      })
      .catch(async (err: unknown) => {
        // The phone app: no answer does not mean signed out. Its own first screen
        // waits for the connection and opens this page again.
        if (isApp() && !(err instanceof api.ApiError && (err.status === 401 || err.status === 403))) {
          if (await saved) return;
          void openStart(err instanceof api.ApiError ? "server" : "offline", window.location.pathname + window.location.search);
          return new Promise<void>(() => {});
        }
        answered = true;
        void forgetRider();
        setUser(null);
      })
      .finally(() => setLoading(false));
    // Once, when the app opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Any API call, anywhere in the app, that ends up fully logged out (both
  // the access cookie and its refresh attempt rejected) reports it here —
  // see api.onUnauthorized's own comment. This is what makes a session
  // invalidated mid-use (expired/revoked refresh cookie, or every session
  // at once if JWT_SECRET ever rotates) redirect to /login immediately via
  // RequireAuth's existing logic, instead of leaving the merchant stuck on
  // a broken page until they happen to reload.
  useEffect(() => {
    return api.onUnauthorized(() => {
      // Signed out from elsewhere, or no longer on the team: their customers go too.
      void forgetRider();
      setUser(null);
    });
  }, []);

  // The shop went offline for its plan while this page was open: ask again who we are, and
  // RequireAuth shows the plan page. Once we know, asking again would only go round in circles.
  const locked = !!user?.billingLocked;
  useEffect(() => {
    if (locked) return;
    let asking = false;
    return api.onBillingLocked(() => {
      if (asking) return;
      asking = true;
      api
        .me()
        .then(setUser)
        .catch(() => undefined)
        .finally(() => (asking = false));
    });
  }, [locked, setUser]);

  // Backstop for RequireAuth's impersonation-expiry handling (see
  // lib/impersonation.ts): by the time a dead token is discovered, `user`
  // is already null, so nothing on it is left to read. Re-derives the flag
  // from the live session on every mount/refresh (not just the moment
  // startImpersonation set it) so a page reload mid-impersonation doesn't
  // lose it, and clears it once a real (non-impersonating) session is the
  // one actually active.
  useEffect(() => {
    if (!user) return;
    if (user.impersonating) rememberImpersonatingShop(user.shopId);
    else {
      forgetImpersonatingShop();
      try {
        localStorage.setItem(LAST_USER, String(user.id));
      } catch {
        // Blocked storage: there is nothing to clean up later either.
      }
    }
  }, [user]);

  // Somebody else signed in, or everybody signed out, in another tab: this one
  // still shows the first person's screen. And the browser's Back button can
  // bring a whole page back from memory after signing out.
  useEffect(() => {
    if (!user || user.impersonating) return;
    const mine = String(user.id);
    const other = (e: StorageEvent) => {
      if ((e.key === LAST_USER || e.key === null) && lastUser() !== mine) reloadPage();
    };
    const back = (e: PageTransitionEvent) => {
      if (e.persisted && lastUser() !== mine) reloadPage();
    };
    window.addEventListener("storage", other);
    window.addEventListener("pageshow", back);
    return () => {
      window.removeEventListener("storage", other);
      window.removeEventListener("pageshow", back);
    };
  }, [user]);

  // A new sign-in. If the last person's session simply ran out, they never
  // signed out: clear what they left and start from a fresh page, so nothing
  // this tab still holds in memory is carried over.
  const arrive = useCallback(
    async (next: AuthUser) => {
      const last = lastUser();
      if (last !== null && last !== String(next.id)) {
        await forgetPerson();
        openPage(homeFor(next));
        return;
      }
      allowRider();
      setUser(next);
    },
    [setUser],
  );

  const login = useCallback(async (identifier: string, password: string, shopId?: number) => {
    const result = await api.login(identifier, password, shopId);
    if ("chooseShop" in result) return { shops: result.shops };
    if ("mfaRequired" in result) return { mfaToken: result.mfaToken };
    await arrive(result.user);
    return null;
  }, [arrive]);

  const refreshUser = useCallback(async () => {
    setUser(await api.me());
  }, []);

  const completeMfa = useCallback(async (mfaToken: string, code: string) => {
    const result = await api.loginMfa(mfaToken, code);
    await arrive(result.user);
  }, [arrive]);

  const signup = useCallback(
    async (data: {
      name: string;
      email: string;
      password: string;
      shopName: string;
      subdomain: string;
      phone?: string;
      businessType?: string;
      trn?: string;
      websiteUrl?: string;
      address?: string;
      operatingModel?: string[];
      branchCount?: string;
      country?: string;
    }) => {
      const result = await api.signup(data);
      if (lastUser() !== null) await forgetPerson();
      setUser(result.user);
      return result;
    },
    [],
  );

  const acceptInvite = useCallback(async (data: { token: string; password: string }) => {
    const result = await api.acceptInvite(data);
    await arrive(result.user);
  }, [arrive]);

  // httpOnly cookies can only be cleared server-side — this is now an
  // awaited network round-trip, not a synchronous local-storage removal
  // (see api.logout's own comment). The next person may use this same phone, so
  // it ends on a freshly loaded page with nothing of this one left. If the
  // server cannot be reached they are still signed in, so nothing is cleared.
  const logout = useCallback(async () => {
    await api.logout();
    void forgetRider();
    if (isApp() && user) await forgetSteps(user.id).catch(() => undefined);
    await forgetPerson();
    openPage("/login");
  }, [user]);

  const value = useMemo(
    () => ({ user, loading, login, completeMfa, refreshUser, signup, acceptInvite, logout }),
    [user, loading, login, completeMfa, refreshUser, signup, acceptInvite, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Whoever is signed in, also where no provider is around. */
export const usePerson = () => useContext(AuthContext)?.user ?? null;
export const useUserId = () => useContext(AuthContext)?.user?.id ?? null;

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
