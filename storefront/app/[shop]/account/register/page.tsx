"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useShop } from "@/lib/shop-context";
import { useAuth } from "@/lib/auth";
import { HttpError, sendPhoneOtp, verifyPhoneOtp } from "@/lib/api";
import { sanitizePhoneInput } from "@/lib/phone";
import { track } from "@/lib/analytics";
import { FIELD_CLASS, BUTTON_PRIMARY_CLASS, AUTH_CARD_CLASS, AUTH_HEADING_CLASS } from "@/lib/form-styles";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import { rich, useT } from "@/lib/i18n";

const RESEND_SECONDS = 60;

export default function RegisterPage() {
  const t = useT();
  const router = useRouter();
  const { shopBasePath, shopSlug, shop } = useShop();
  const otpRequired = shop?.phoneOtpRequired === true;
  const { register } = useAuth();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // The number (or email) already has an account here. It may be this person's, or
  // someone else's who typed it: both ways on are offered.
  const [exists, setExists] = useState(false);
  // Phone code step (only when the shop asks for it).
  const [step, setStep] = useState<"details" | "code">("details");
  const [code, setCode] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  // A proof is single use but survives a rejected password, so it is kept for
  // the number it was issued for while the customer fixes their details.
  const [proof, setProof] = useState<{ phone: string; value: string } | null>(null);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  async function requestCode() {
    setError(null);
    setNotice(null);
    try {
      await sendPhoneOtp(shopSlug, phone);
      setResendIn(RESEND_SECONDS);
      setNotice(t("If this number can receive codes, one is on its way."));
    } catch {
      setError(t("We could not send a code. Check your connection and try again."));
    }
  }

  async function finish(phoneProof?: string) {
    await register({ name, phone, email: email || undefined, password, phoneProof, separateAccount: exists || undefined });
    track("sign_up", { method: "password" });
    router.push(`${shopBasePath}/account`);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      if (otpRequired) {
        if (step === "details") {
          if (proof && proof.phone === phone) {
            await finish(proof.value);
          } else {
            await requestCode();
            setCode("");
            setStep("code");
          }
          return;
        }
        let verified: { proof: string };
        try {
          verified = await verifyPhoneOtp(shopSlug, phone, code);
        } catch {
          setError(t("That code did not work. Check it, or request a new one."));
          return;
        }
        setProof({ phone, value: verified.proof });
        try {
          await finish(verified.proof);
        } catch (err) {
          setStep("details");
          setError(err instanceof Error ? err.message : t("Could not create your account"));
        }
        return;
      }
      await finish();
    } catch (err) {
      if (err instanceof HttpError && err.code === "account_exists") {
        setExists(true);
        return;
      }
      setError(err instanceof Error ? err.message : t("Could not create your account"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <StorefrontPageShell variant="narrow">
      <form onSubmit={handleSubmit} className={AUTH_CARD_CLASS}>
      <h1 className={AUTH_HEADING_CLASS}>{t("Create an account")}</h1>
      <p className="text-sm text-zinc-500">
        {t("Ordered from us before without an account? You can add those orders once you are signed in.")}
      </p>

      {otpRequired && step === "code" ? (
        <>
          <p className="text-sm text-zinc-500">
            {t("Enter the 6 digit code we sent to {phone}.", { phone })}
          </p>
          <div>
            <label htmlFor="phone-code" className="text-sm font-medium block mb-1">
              {t("Verification code")}
            </label>
            <input
              id="phone-code"
              required
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              className={FIELD_CLASS}
            />
          </div>
          {notice && <p className="text-sm text-zinc-500">{notice}</p>}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <button
              type="button"
              disabled={resendIn > 0}
              onClick={() => void requestCode()}
              className="tap text-accent-text hover:underline disabled:opacity-50 disabled:no-underline"
            >
              {resendIn > 0 ? t("Send a new code in {resendIn}s", { resendIn }) : t("Send a new code")}
            </button>
            <button
              type="button"
              onClick={() => {
                setStep("details");
                setError(null);
              }}
              className="text-accent-text hover:underline"
            >
              {t("Change details")}
            </button>
          </div>
        </>
      ) : (
      <>
      <div>
        <label className="text-sm font-medium block mb-1">{t("Name")}</label>
        <input required value={name} onChange={(e) => setName(e.target.value)} className={FIELD_CLASS} />
      </div>
      <div>
        <label className="text-sm font-medium block mb-1">{t("Phone")}</label>
        <input
          required
          type="tel"
          inputMode="tel"
          maxLength={20}
          value={phone}
          onChange={(e) => {
            setPhone(sanitizePhoneInput(e.target.value));
            setExists(false);
          }}
          className={FIELD_CLASS}
        />
      </div>
      <div>
        <label className="text-sm font-medium block mb-1">{exists ? t("Email") : t("Email (optional)")}</label>
        <input type="email" required={exists} value={email} onChange={(e) => setEmail(e.target.value)} className={FIELD_CLASS} />
        <p className="text-xs text-zinc-500 mt-1 max-md:text-sm">{exists
            ? t("We need it to tell the two accounts apart, and to reset your password.")
            : t("Needed only if you want to be able to reset your password by email.")}</p>
      </div>
      <div>
        <label className="text-sm font-medium block mb-1">{t("Password")}</label>
        <input
          required
          type="password"
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={FIELD_CLASS}
        />
      </div>

      </>
      )}

      {exists && (
        <div role="alert" className="rounded-lg border border-black/10 p-3 text-sm">
          <p className="font-medium">{t("There is already an account with this phone number or email.")}</p>
          <p className="mt-1 text-zinc-500">
            {rich(t("If it is yours, {link}. If it is not, add your email above and create your own account."), {
              link: (
                <Link href={`${shopBasePath}/account/login`} className="text-accent-text hover:underline">
                  {t("sign in instead")}
                </Link>
              ),
            })}
          </p>
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}

      <button type="submit" disabled={submitting} className={`w-full ${BUTTON_PRIMARY_CLASS}`}>
        {submitting
          ? t("Please wait…")
          : otpRequired
            ? step === "code"
              ? t("Verify and create account")
              : t("Send verification code")
            : exists
              ? t("Create my own account")
              : t("Create account")}
      </button>

      <p className="text-sm text-zinc-500">
        {t("Already have an account?")}{" "}
        <Link href={`${shopBasePath}/account/login`} className="text-accent-text hover:underline">
          {t("Sign in")}
        </Link>
      </p>
      </form>
    </StorefrontPageShell>
  );
}
