"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useShop } from "@/lib/shop-context";
import { accountReturnPath } from "@/lib/return-path";
import { useAuth } from "@/lib/auth";
import { FIELD_CLASS, BUTTON_PRIMARY_CLASS, AUTH_CARD_CLASS, AUTH_HEADING_CLASS } from "@/lib/form-styles";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import { useT } from "@/lib/i18n";

export default function LoginPage() {
  const t = useT();
  const router = useRouter();
  const { shopBasePath } = useShop();
  const { login } = useAuth();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await login(identifier, password);
      // Read here, not with useSearchParams, which would need its own Suspense.
      router.push(`${shopBasePath}${accountReturnPath(new URLSearchParams(window.location.search).get("next"))}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not sign in"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <StorefrontPageShell variant="narrow">
      <form onSubmit={handleSubmit} className={AUTH_CARD_CLASS}>
      <h1 className={AUTH_HEADING_CLASS}>{t("Sign in")}</h1>

      <div>
        <label className="text-sm font-medium block mb-1">{t("Phone or email")}</label>
        <input
          required
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          className={FIELD_CLASS}
        />
      </div>
      <div>
        <label className="text-sm font-medium block mb-1">{t("Password")}</label>
        <input
          required
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={FIELD_CLASS}
        />
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <button type="submit" disabled={submitting} className={`w-full ${BUTTON_PRIMARY_CLASS}`}>
        {submitting ? t("Signing in…") : t("Sign in")}
      </button>

      <div className="text-sm text-zinc-500 space-y-1">
        <p>
          <Link href={`${shopBasePath}/account/forgot-password`} className="tap text-accent-text hover:underline">
            {t("Forgot your password?")}
          </Link>
        </p>
        <p>
          {t("No account yet?")}{" "}
          <Link href={`${shopBasePath}/account/register`} className="text-accent-text hover:underline">
            {t("Create one")}
          </Link>
        </p>
      </div>
      </form>
    </StorefrontPageShell>
  );
}
