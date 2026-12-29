"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useShop } from "@/lib/shop-context";
import { useAuth } from "@/lib/auth";
import { wishlistEnabled } from "@/lib/wishlist";
import { exportMyData, requestEmailVerification, updateMyProfile } from "@/lib/api";
import { sanitizePhoneInput } from "@/lib/phone";
import { FIELD_CLASS, BUTTON_PRIMARY_CLASS, BUTTON_OUTLINE_CLASS } from "@/lib/form-styles";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import DeleteAccountModal from "@/components/DeleteAccountModal";
import MarketingConsentCard from "@/components/MarketingConsentCard";
import MyCompanies from "@/components/company/MyCompanies";
import LoyaltyCard from "@/components/LoyaltyCard";
import { useT } from "@/lib/i18n";

export default function AccountDashboardPage() {
  const t = useT();
  const router = useRouter();
  const { shopSlug, shopBasePath, themeConfig, shop } = useShop();
  const { customer, loading, logout, refreshProfile } = useAuth();

  useEffect(() => {
    if (!loading && !customer) router.replace(`${shopBasePath}/account/login`);
  }, [loading, customer, shopBasePath, router]);

  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [verifySent, setVerifySent] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  function startEditing() {
    if (!customer) return;
    setName(customer.name);
    setEmail(customer.email ?? "");
    setPhone(customer.phone);
    setCurrentPassword("");
    setEditing(true);
    setError(null);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await updateMyProfile(shopSlug, {
        name,
        email: email || undefined,
        phone,
        ...(needsPassword ? { currentPassword } : {}),
      });
      await refreshProfile();
      setEditing(false);
      setVerifySent(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not save your changes"));
    } finally {
      setSaving(false);
    }
  }

  async function handleSendVerification() {
    setVerifyError(null);
    try {
      await requestEmailVerification(shopSlug);
      setVerifySent(true);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : t("Could not send the link"));
    }
  }

  async function handleLogout() {
    await logout();
    router.push(shopBasePath || "/");
  }

  // Fetched via an authenticated JS fetch (not a plain <a href>, which
  // can't attach the bearer token) then turned into a Blob download
  // client-side — same pattern as OrderDetailPage's invoice download.
  async function handleDownloadData() {
    setExporting(true);
    setExportError(null);
    try {
      const data = await exportMyData(shopSlug);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "my-data.json";
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : t("Failed to download your data"));
    } finally {
      setExporting(false);
    }
  }

  async function handleAccountDeleted() {
    setShowDeleteModal(false);
    await logout();
    router.push(shopBasePath || "/");
  }

  if (loading || !customer) {
    return <p className="text-zinc-500">{t("Loading…")}</p>;
  }

  // The server asks for the password only when replacing the email of an account whose email is verified.
  const needsPassword =
    customer.emailVerified === true && email.trim().toLowerCase() !== (customer.email ?? "").toLowerCase();

  return (
    <StorefrontPageShell variant="medium" className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{t("My account")}</h1>
        <button onClick={handleLogout} className={`h-9 max-md:h-11 px-3 rounded-lg text-sm cursor-pointer ${BUTTON_OUTLINE_CLASS}`}>
          {t("Sign out")}
        </button>
      </div>

      <div className="rounded-lg border border-black/10 p-4">
        {!editing ? (
          <div className="space-y-2">
            <div className="flex justify-between text-sm">
              <span className="text-zinc-500">{t("Name")}</span>
              <span><bdi>{customer.name}</bdi></span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-zinc-500">{t("Phone")}</span>
              <span>{customer.phone}</span>
            </div>
            <div className="flex justify-between text-sm max-md:gap-4">
              <span className="text-zinc-500">{t("Email")}</span>
              <span className="max-md:min-w-0 max-md:break-words max-md:text-end">{customer.email ?? "-"}</span>
            </div>
            {customer.email && (
              <div className="text-sm">
                {customer.emailVerified ? (
                  <p className="text-zinc-500">{t("Email verified. Password resets are sent here.")}</p>
                ) : (
                  <div className="space-y-1">
                    <p className="text-zinc-500">
                      {t("This email is not verified. We only send password resets to a verified address.")}
                    </p>
                    {verifySent ? (
                      <p className="text-zinc-500">{t("Check your inbox for the verification link.")}</p>
                    ) : (
                      <button
                        type="button"
                        onClick={handleSendVerification}
                        className="tap text-accent-text hover:underline cursor-pointer"
                      >
                        {t("Send verification link")}
                      </button>
                    )}
                    {verifyError && <p className="text-red-600">{verifyError}</p>}
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={startEditing}
              className={`mt-2 h-9 max-md:h-11 px-3 rounded-lg text-sm cursor-pointer ${BUTTON_OUTLINE_CLASS}`}
            >
              {t("Edit profile")}
            </button>
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-3">
            <div>
              <label className="text-sm font-medium block mb-1">{t("Name")}</label>
              <input required value={name} onChange={(e) => setName(e.target.value)} className={FIELD_CLASS} />
            </div>
            <div>
              <label className="text-sm font-medium block mb-1">{t("Phone")}</label>
              <input
                required
                type="tel"
                value={phone}
                onChange={(e) => setPhone(sanitizePhoneInput(e.target.value))}
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label className="text-sm font-medium block mb-1">{t("Email")}</label>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={FIELD_CLASS} />
            </div>
            {needsPassword && (
              <div>
                <label htmlFor="current-password" className="text-sm font-medium block mb-1">
                  {t("Current password")}
                </label>
                <input
                  id="current-password"
                  required
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className={FIELD_CLASS}
                />
                <p className="text-xs text-zinc-500 mt-1 max-md:text-sm">{t("Needed to change a verified email address.")}</p>
              </div>
            )}
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="flex gap-2">
              <button type="submit" disabled={saving} className={BUTTON_PRIMARY_CLASS}>
                {saving ? t("Saving…") : t("Save")}
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className={`h-10 max-md:h-11 px-4 rounded-lg text-sm cursor-pointer ${BUTTON_OUTLINE_CLASS}`}
              >
                {t("Cancel")}
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Link
          href={`${shopBasePath}/account/orders`}
          className="rounded-lg border border-black/10 p-4 hover:border-accent/50 transition-colors"
        >
          <p className="font-medium">{t("Order history")}</p>
          <p className="text-sm text-zinc-500">{t("View your past orders")}</p>
        </Link>
        <Link
          href={`${shopBasePath}/account/addresses`}
          className="rounded-lg border border-black/10 p-4 hover:border-accent/50 transition-colors"
        >
          <p className="font-medium">{t("Saved addresses")}</p>
          <p className="text-sm text-zinc-500">{t("Manage delivery addresses")}</p>
        </Link>
        {shop?.giftOptions && (
          <Link
            href={`${shopBasePath}/account/recipients`}
            className="rounded-lg border border-black/10 p-4 hover:border-accent/50 transition-colors"
          >
            <p className="font-medium">{t("People you send gifts to")}</p>
            <p className="text-sm text-zinc-500">{t("Their addresses and dates to remember")}</p>
          </Link>
        )}
        {wishlistEnabled(themeConfig) && (
          <Link
            href={`${shopBasePath}/account/wishlist`}
            className="rounded-lg border border-black/10 p-4 hover:border-accent/50 transition-colors"
          >
            <p className="font-medium">{t("Wishlist")}</p>
            <p className="text-sm text-zinc-500">{t("Products you have saved")}</p>
          </Link>
        )}
        <MyCompanies />
      </div>

      <LoyaltyCard />

      <MarketingConsentCard />

      <div className="rounded-lg border border-black/10 p-4 space-y-3">
        <div>
          <p className="font-medium">{t("Privacy")}</p>
          <p className="text-sm text-zinc-500">{t("Download or delete the personal data we hold about you.")}</p>
        </div>
        {exportError && <p className="text-sm text-red-600">{exportError}</p>}
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleDownloadData}
            disabled={exporting}
            className={`h-9 max-md:h-11 px-3 rounded-lg text-sm cursor-pointer disabled:opacity-50 ${BUTTON_OUTLINE_CLASS}`}
          >
            {exporting ? t("Preparing…") : t("Download my data")}
          </button>
          <button
            type="button"
            onClick={() => setShowDeleteModal(true)}
            className="h-9 max-md:h-11 px-3 rounded-lg text-sm cursor-pointer text-red-600 border border-red-300 hover:bg-red-50"
          >
            {t("Delete my account")}
          </button>
        </div>
      </div>

      {showDeleteModal && (
        <DeleteAccountModal
          shopSlug={shopSlug}
          onClose={() => setShowDeleteModal(false)}
          onDeleted={handleAccountDeleted}
        />
      )}
    </StorefrontPageShell>
  );
}
