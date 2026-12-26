"use client";

import { useState } from "react";
import Link from "next/link";
import { useShop } from "@/lib/shop-context";
import { forgotCustomerPassword } from "@/lib/api";
import { FIELD_CLASS, BUTTON_PRIMARY_CLASS, AUTH_CARD_CLASS, AUTH_HEADING_CLASS } from "@/lib/form-styles";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import { useT } from "@/lib/i18n";

export default function ForgotPasswordPage() {
  const t = useT();
  const { shopSlug } = useShop();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [devResetLink, setDevResetLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await forgotCustomerPassword(shopSlug, email);
      setSent(true);
      setDevResetLink(res.devResetLink ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Something went wrong"));
    } finally {
      setSubmitting(false);
    }
  }

  if (sent) {
    return (
      <StorefrontPageShell variant="narrow">
        <div className={`${AUTH_CARD_CLASS} space-y-3`}>
          <h1 className={AUTH_HEADING_CLASS}>{t("Check your email")}</h1>
          <p className="text-sm text-zinc-500">
            {t("If a verified account with that email exists, we've sent a link to reset your password.")}
          </p>
          {devResetLink && (
            <p className="text-xs text-zinc-500 break-all">
              Dev mode, reset link:{" "}
              <Link href={devResetLink.replace(/^https?:\/\/[^/]+/, "")} className="text-accent-text hover:underline">
                {devResetLink}
              </Link>
            </p>
          )}
        </div>
      </StorefrontPageShell>
    );
  }

  return (
    <StorefrontPageShell variant="narrow">
      <form onSubmit={handleSubmit} className={AUTH_CARD_CLASS}>
        <h1 className={AUTH_HEADING_CLASS}>{t("Reset your password")}</h1>
        <p className="text-sm text-zinc-500">
          {t("Enter the email address you verified on your account. We only send a reset link to a verified address. If you have not verified one yet, sign in and verify it from My account.")}
        </p>
        <div>
          <label className="text-sm font-medium block mb-1">{t("Email")}</label>
          <input
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={FIELD_CLASS}
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={submitting} className={`w-full ${BUTTON_PRIMARY_CLASS}`}>
          {submitting ? t("Sending…") : t("Send reset link")}
        </button>
      </form>
    </StorefrontPageShell>
  );
}
