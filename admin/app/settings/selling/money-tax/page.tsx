"use client";

import ActionBar from "@/components/phone/ActionBar";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { getPaymentSettings, getShop, updateShop } from "@/lib/api";
import { normalizeTrn, validateTrn } from "@/lib/validators";
import { stripeBlockedForCurrency } from "@/lib/blocked-gateway-currencies";
import StripeCurrencyNotice from "@/components/StripeCurrencyNotice";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Toggle from "@/components/ui/Toggle";
import PageShell from "@/components/ui/PageShell";
import { useToast } from "@/components/ui/Toast";
import SettingsContentSkeleton, { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";

// Gulf-region currencies plus USD. SUPPORTED_CURRENCIES in the backend's
// UpdateShopDto is the real gate and matches this list (Phase 2a/A6).
const CURRENCIES = ["AED", "SAR", "KWD", "QAR", "BHD", "OMR", "USD"];

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-sm font-medium text-text-secondary dark:text-zinc-400 block mb-1.5">{label}</label>
      {children}
    </div>
  );
}

// Money & Tax (audit §14.4): the one home for currency, tax rate, tax type,
// tax on delivery and the tax label. Before this, currency and the label were
// in Store Configuration while the rate, the type and tax-on-delivery were
// reachable only through an outlet's Basic Info tab, i.e. three halves of one
// decision on two pages. All five are shop-wide fields written through the same
// PATCH /shop as before.
export default function MoneyTaxPage() {
  const [loaded, setLoaded] = useState(false);
  const [currency, setCurrency] = useState("");
  const [taxRate, setTaxRate] = useState("0");
  const [taxInclusive, setTaxInclusive] = useState(true);
  const [taxOnDelivery, setTaxOnDelivery] = useState(false);
  const [taxDisplayText, setTaxDisplayText] = useState("");
  const [trn, setTrn] = useState("");
  const [trnError, setTrnError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [stripeEnabled, setStripeEnabled] = useState(false);
  const toast = useToast();

  // Only decides whether the Stripe currency warning shows; a failure here
  // just means no warning, never a broken page.
  useEffect(() => {
    let live = true;
    getPaymentSettings()
      .then((rows) => {
        if (live) setStripeEnabled(rows.some((r) => r.provider === "stripe" && r.enabled));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  // Try again bumps `reloadKey`; a failed request ends in an error with Try
  // again, never the skeleton for good.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let live = true;
    getShop()
      .then((s) => {
        if (!live) return;
        setLoadError(null);
        setCurrency(s.currency);
        setTaxRate(s.taxRate);
        setTaxInclusive(s.taxInclusive);
        setTaxOnDelivery(s.taxOnDelivery);
        setTaxDisplayText(s.taxDisplayText ?? "");
        setTrn(s.trn ?? "");
        setLoaded(true);
      })
      .catch((err) => {
        if (live) setLoadError(err instanceof Error ? err.message : "Failed to load settings");
      });
    return () => {
      live = false;
    };
  }, [reloadKey]);

  async function handleSave() {
    const cleanTrn = normalizeTrn(trn);
    const check = trn.trim() && !cleanTrn ? { valid: false, message: "Enter a valid TRN" } : validateTrn(cleanTrn);
    setTrnError(check.message);
    if (!check.valid) {
      toast("Check the TRN", "error");
      return;
    }
    setSaving(true);
    try {
      await updateShop({
        currency,
        taxRate: Number(taxRate) || 0,
        taxInclusive,
        taxOnDelivery,
        taxDisplayText,
        trn: cleanTrn,
      });
      setTrn(cleanTrn);
      toast("Money and tax settings saved");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save money and tax settings", "error");
    } finally {
      setSaving(false);
    }
  }

  if (!loaded) {
    return loadError ? (
      <SettingsLoadFailed
        onRetry={() => {
          setLoadError(null);
          setReloadKey((k) => k + 1);
        }}
      />
    ) : (
      <SettingsContentSkeleton />
    );
  }

  return (
    <PageShell>
      <div className="space-y-4">
        <Card>
          <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50 mb-1">Currency</h3>
          <p className="text-xs text-text-faint mb-4">Shop-wide.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <Field label="Currency">
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="flex h-9 w-full rounded-[10px] border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 px-3 py-2 text-sm shadow-sm shadow-black/5 outline-none cursor-pointer transition-shadow focus:border-accent focus:ring-[3px] focus:ring-accent/20"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-text-faint">
                Applies to new orders. Orders already placed keep the currency they
                were charged in, so past totals, invoices and reports do not change.
              </p>
              {stripeEnabled && stripeBlockedForCurrency(currency) && (
                <StripeCurrencyNotice className="mt-2" />
              )}
            </Field>
          </div>
        </Card>

        <Card>
          <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50 mb-1">Tax</h3>
          <p className="text-xs text-text-faint mb-4">
            Shop-wide, not per outlet. Each product is taxed at the rate of its own tax class; classes are managed
            under{" "}
            <Link href="/settings/business/tax-classes" className="text-accent-text dark:text-accent hover:underline">
              Tax Classes
            </Link>
            .
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <Input
              label="Tax Rate (%)"
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={taxRate}
              onChange={(e) => setTaxRate(e.target.value)}
            />
            <Field label="Tax Type">
              <SegmentedToggle
                value={taxInclusive ? "inclusive" : "exclusive"}
                onChange={(v) => setTaxInclusive(v === "inclusive")}
                options={[
                  { value: "exclusive", label: "Exclusive" },
                  { value: "inclusive", label: "Inclusive" },
                ]}
              />
            </Field>
            <Field label="Tax on delivery fee">
              <Toggle
                checked={taxOnDelivery}
                onChange={setTaxOnDelivery}
                tooltip="Off applies tax to the goods only, which is how orders have always been priced here."
              />
            </Field>
            <Input
              label="Tax Display Text"
              placeholder="e.g. Including VAT"
              value={taxDisplayText}
              onChange={(e) => setTaxDisplayText(e.target.value)}
            />
            <div>
              <Input
                label="Tax registration number (TRN)"
                inputMode="numeric"
                autoComplete="off"
                placeholder="e.g. 100123456700003"
                value={trn}
                error={trnError}
                onChange={(e) => {
                  setTrn(e.target.value);
                  setTrnError(undefined);
                }}
              />
              <p className="mt-1.5 text-xs text-text-faint">Printed on new invoices and credit notes. New invoices are then titled Tax Invoice; ones already issued do not change. Leave it empty if you are not registered for VAT.</p>
            </div>
          </div>
        </Card>

        <ActionBar>
          <Button variant="primary" onClick={handleSave} disabled={saving} loading={saving} className="w-fit">
            <Check className="size-4 inline -mt-0.5 me-1" />
            Save changes
          </Button>
        </ActionBar>
      </div>
    </PageShell>
  );
}
