"use client";

import { useState, type FormEvent } from "react";
import { usePlatformAuth } from "@/lib/platform-auth-context";
import { PlatformApiError } from "@/lib/platform-api";
import Input from "@/components/ui/Input";
import Checkbox from "@/components/ui/Checkbox";
import Button from "@/components/ui/Button";
import RequitalLogo from "@/components/brand/RequitalLogo";

export default function PlatformLoginPage() {
  const { login, completeMfa } = usePlatformAuth();
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [trustDevice, setTrustDevice] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mfaToken) {
        await completeMfa(mfaToken, code.trim(), trustDevice);
      } else {
        const pending = await login(email, password);
        if (pending) setMfaToken(pending.mfaToken);
      }
    } catch (err) {
      const status = err instanceof PlatformApiError ? err.status : undefined;
      const apiCode = err instanceof PlatformApiError ? err.code : undefined;
      if (mfaToken && status === 401 && apiCode !== "mfa_invalid") {
        // pending token expired: start again
        setMfaToken(null);
        setCode("");
      }
      setError(
        status === 429
          ? apiCode === "mfa_locked" && err instanceof Error
            ? err.message
            : "Too many attempts. Please wait a moment."
          : mfaToken
            ? apiCode === "mfa_invalid"
              ? "That code is not valid."
              : "Your sign-in expired. Start again."
            : "Incorrect email or password.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-surface-platform flex min-h-screen items-center justify-center bg-platform-bg px-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-platform-surface p-8">
        <div className="mb-6 text-center">
          <div className="flex items-center justify-center gap-2.5">
            <RequitalLogo variant="wordmark-r" tone="dark" className="h-6 w-auto" />
            <span className="rounded border border-platform-accent/40 px-1.5 py-0.5 text-[11px] max-md:text-xs font-bold uppercase tracking-wider text-platform-accent">
              Platform
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-300">Platform staff sign-in only</p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          {mfaToken ? (
            <>
              <Input
                label="Authentication code"
                autoComplete="one-time-code"
                autoFocus
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
              <p className="text-xs text-slate-300">
                Enter the 6 digit code from your authenticator app, or a recovery code.
              </p>
              <Checkbox
                label="Stay signed in on this device for 30 days"
                checked={trustDevice}
                onChange={(e) => setTrustDevice(e.target.checked)}
              />
              <p className="text-xs text-slate-300">
                Only tick this on your own device. You can end it any time under Security.
              </p>
            </>
          ) : (
            <>
          <Input
            label="Email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Input
            label="Password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
            </>
          )}
          {error && (
            <div
              role="alert"
              className="rounded-md border border-red-800 bg-red-950 px-3 py-2 text-[13px] text-red-300"
            >
              {error}
            </div>
          )}
          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            className="w-full justify-center"
          >
            {mfaToken ? "Verify" : "Sign in"}
          </Button>
          {mfaToken && (
            <button
              type="button"
              className="w-full text-center text-xs text-slate-300 underline"
              onClick={() => {
                setMfaToken(null);
                setCode("");
                setError(null);
              }}
            >
              Back to sign in
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
