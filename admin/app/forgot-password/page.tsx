"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { forgotPassword } from "@/lib/api";
import Input from "@/components/ui/Input";
import Button from "@/components/ui/Button";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import AuthCard from "@/components/auth/AuthCard";
import { AUTH_INPUT_CLASS } from "@/components/auth/auth-input-class";

export default function ForgotPasswordPage() {
  const [identifier, setIdentifier] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  // DEV-ONLY: no real email-sending infrastructure exists yet — see
  // backend/src/common/email.ts. The link is only ever echoed back outside
  // NODE_ENV=production.
  const [devResetLink, setDevResetLink] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result = await forgotPassword(identifier.trim());
      setSent(true);
      if (result.devResetLink) setDevResetLink(result.devResetLink);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthCard heading="Reset your password" subtitle="We'll email you a reset link">
      <div className="space-y-4">
        {sent ? (
          <div className="space-y-3 text-center">
            <p className="text-sm text-text-secondary dark:text-zinc-400">
              If there is an account with an email, a reset link is on its way. No email on your account? Ask your shop to send you a reset link.
            </p>
            {devResetLink && (
              <p className="text-xs text-text-faint dark:text-zinc-500 break-all">
                Dev-only (no email sending yet):{" "}
                <a href={devResetLink} className="text-accent hover:underline">
                  {devResetLink}
                </a>
              </p>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && <InlineErrorMessage>{error}</InlineErrorMessage>}
            <Input
              label="Email or phone"
              type="text"
              inputMode="email"
              autoCapitalize="none"
              autoComplete="username"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              className={AUTH_INPUT_CLASS}
            />
            <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
              {submitting ? "Sending…" : "Send reset link"}
            </Button>
          </form>
        )}

        <p className="text-sm text-center text-text-muted dark:text-zinc-400">
          <Link href="/login" className="underline decoration-transparent hover:decoration-current max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:px-2">
            Back to sign in
          </Link>
        </p>
      </div>
    </AuthCard>
  );
}
