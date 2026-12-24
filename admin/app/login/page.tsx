"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Store } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { ApiError, type LoginShop } from "@/lib/api";
import { STAFF_ROLE_LABELS } from "@/lib/types";
import Input from "@/components/ui/Input";
import Button from "@/components/ui/Button";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import { useIsApp } from "@/lib/useIsApp";
import AuthCard from "@/components/auth/AuthCard";
import { AUTH_INPUT_CLASS } from "@/components/auth/auth-input-class";

const ERROR_INPUT_CLASS = "!border-2 !border-red-600 dark:!border-red-600";

// Prefers err.status (ApiError, see lib/api.ts's own comment on why status
// beats string-matching). When a status is present we trust it outright and
// never fall through to the substring checks: a 403 "invalid csrf token"
// (a stale session cookie blocking the login POST, see backend
// common/csrf.ts) was matching `includes("invalid")` and rendering as
// "Incorrect email or password.", making a CSRF failure impossible to tell
// apart from a genuine bad password. The substring matching is only a
// fallback for a non-ApiError rejection (a network-level Error with no
// status) that still happens to carry one of these words.
function describeLoginError(err: unknown): string {
  const status = err instanceof ApiError ? err.status : undefined;

  if (status !== undefined) {
    if (status === 401) return err instanceof ApiError && err.code === "mfa_invalid" ? "That code is not valid." : "Incorrect login or password.";
    if (status === 429) return err instanceof ApiError && err.code === "mfa_locked" ? err.message : "Too many attempts. Please wait a moment.";
    // Only ever after a correct password: switched off, or the shop is suspended.
    if (status === 403 && err instanceof ApiError && /switched off|suspended/.test(err.message)) return err.message;
    if (status === 423) return "Account locked. Please reset your password.";
    return "Something went wrong. Please try again.";
  }

  const message = err instanceof Error ? err.message.toLowerCase() : "";
  if (message.includes("invalid") || message.includes("incorrect")) {
    return "Incorrect login or password.";
  }
  if (message.includes("too many") || message.includes("rate")) {
    return "Too many attempts. Please wait a moment.";
  }
  if (message.includes("locked")) {
    return "Account locked. Please reset your password.";
  }
  return "Something went wrong. Please try again.";
}

export default function LoginPage() {
  const { login, completeMfa } = useAuth();
  const inApp = useIsApp();
  // Set once the password was right but a second factor is on: no session
  // exists yet, only this short-lived pending token.
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState("");
  // An email or a phone number.
  const [identifier, setIdentifier] = useState("");
  // One phone can have an account at several shops: shown once the password is right.
  const [shops, setShops] = useState<LoginShop[] | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Bumped on every failed submit and used as each input wrapper's `key` —
  // changing an element's key forces React to remount it, which is what
  // makes the shake replay on a second (or third...) failed attempt even
  // though `error` itself doesn't change value between them.
  const [shakeKey, setShakeKey] = useState(0);

  async function signIn(shopId?: number) {
    const pending = await login(identifier.trim(), password, shopId);
    if (!pending) return;
    if ("shops" in pending) setShops(pending.shops);
    else {
      setShops(null);
      setMfaToken(pending.mfaToken);
    }
  }

  async function pickShop(shopId: number) {
    setError(null);
    setSubmitting(true);
    try {
      await signIn(shopId);
    } catch (err) {
      setShops(null);
      setError(describeLoginError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mfaToken) {
        await completeMfa(mfaToken, code.trim());
      } else {
        await signIn();
      }
    } catch (err) {
      // A pending token that expired (5 minutes) or went stale: start over.
      if (mfaToken && err instanceof ApiError && err.status === 401 && err.code !== "mfa_invalid") {
        setMfaToken(null);
        setCode("");
      }
      setError(describeLoginError(err));
      setShakeKey((k) => k + 1);
    } finally {
      setSubmitting(false);
    }
  }

  function clearErrorOnChange() {
    if (error) setError(null);
  }

  if (mfaToken) {
    return (
      <AuthCard heading="Two-factor authentication" subtitle="Enter the code from your authenticator app">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div key={`code-${shakeKey}`} className={error ? "shake" : undefined}>
            <Input
              label="Authentication code"
              inputMode="text"
              autoComplete="one-time-code"
              autoFocus
              required
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                clearErrorOnChange();
              }}
              aria-invalid={error ? true : undefined}
              className={`${AUTH_INPUT_CLASS} ${error ? ERROR_INPUT_CLASS : ""}`}
            />
            <p className="mt-1 text-xs text-text-muted">
              Enter the 6 digit code from your authenticator app, or one of your recovery codes.
            </p>
            {error && <InlineErrorMessage className="mt-2">{error}</InlineErrorMessage>}
          </div>
          <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
            {submitting ? "Verifying…" : "Verify"}
          </Button>
          <p className="text-sm text-center">
            <button
              type="button"
              className="underline text-text-muted"
              onClick={() => {
                setMfaToken(null);
                setCode("");
                setError(null);
              }}
            >
              Back to sign in
            </button>
          </p>
        </form>
      </AuthCard>
    );
  }

  if (shops) {
    return (
      <AuthCard heading="Which shop?" subtitle="Your number has an account at more than one shop">
        <ul className="space-y-2.5">
          {shops.map((shop) => (
            <li key={shop.shopId}>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void pickShop(shop.shopId)}
                className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-border bg-white p-3 text-start transition-colors hover:border-accent-mid hover:bg-accent-tint disabled:opacity-60 dark:border-white/10 dark:bg-white/5 dark:hover:bg-white/10"
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-tint text-accent dark:bg-accent/15">
                  <Store className="size-5" strokeWidth={1.8} />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-zinc-900 dark:text-white">{shop.name}</span>
                  <span className="block text-xs text-text-muted dark:text-zinc-400">{STAFF_ROLE_LABELS[shop.role]}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-center text-sm">
          <button type="button" className="text-text-muted underline" onClick={() => setShops(null)}>
            Back to sign in
          </button>
        </p>
      </AuthCard>
    );
  }

  return (
    <AuthCard heading="Welcome back" subtitle="Sign in to your shop">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div key={`login-${shakeKey}`} className={error ? "shake" : undefined}>
          <Input
            label="Email or phone"
            type="text"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={identifier}
            onChange={(e) => {
              setIdentifier(e.target.value);
              clearErrorOnChange();
            }}
            aria-invalid={error ? true : undefined}
            className={`${AUTH_INPUT_CLASS} ${error ? ERROR_INPUT_CLASS : ""}`}
          />
        </div>
        <div key={`password-${shakeKey}`} className={error ? "shake" : undefined}>
          <Input
            label="Password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              clearErrorOnChange();
            }}
            aria-invalid={error ? true : undefined}
            className={`${AUTH_INPUT_CLASS} ${error ? ERROR_INPUT_CLASS : ""}`}
          />
          {error && <InlineErrorMessage className="mt-2">{error}</InlineErrorMessage>}
        </div>
        <p className="text-end -mt-2">
          <Link href="/forgot-password" className="text-sm text-accent hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center">
            Forgot password?
          </Link>
        </p>

        <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
          {submitting ? "Signing in…" : "Sign in"}
        </Button>

        {inApp ? (
          <p className="text-center text-sm text-text-muted dark:text-zinc-400">
            <Link href="/legal/privacy" className="inline-flex min-h-11 items-center underline">
              Privacy
            </Link>
          </p>
        ) : (
          <p className="text-sm text-center text-text-muted dark:text-zinc-400">
            New shop?{" "}
            <Link href="/signup" className="underline decoration-transparent hover:decoration-current">
              Create one
            </Link>
          </p>
        )}
      </form>
    </AuthCard>
  );
}
