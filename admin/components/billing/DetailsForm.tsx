"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import Modal from "@/components/ui/Modal";
import Select from "@/components/ui/Select";
import { ApiError, billing } from "@/lib/api";
import type { BillingDetails } from "@/lib/billing";

const COUNTRIES: Record<string, string> = {
  AE: "United Arab Emirates",
  SA: "Saudi Arabia",
  KW: "Kuwait",
  QA: "Qatar",
  BH: "Bahrain",
  OM: "Oman",
};

export default function DetailsForm({
  details,
  next,
  onClose,
  onSaved,
}: {
  details: BillingDetails;
  next: boolean;
  onClose: () => void;
  onSaved: (d: BillingDetails) => void;
}) {
  const [form, setForm] = useState({ ...details, countryCode: details.countryCode || "AE", code: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  // Only an account with two-factor is asked, and only when it changes saved details.
  const [needsCode, setNeedsCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const field = (name: keyof typeof form & string) => ({
    value: String(form[name] ?? ""),
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [name]: e.target.value }),
    error: errors[name],
  });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError(null);
    try {
      const { legalName, email, extraEmail, countryCode, city, address, taxId, code } = form;
      onSaved(await billing.saveDetails({ legalName, email, extraEmail, countryCode, city, address, taxId: taxId.replace(/\s/g, ""), ...(needsCode && code ? { code } : {}) }));
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError) {
        if (err.code === "two_factor_code_needed") setNeedsCode(true);
        if (err.fieldErrors) return setErrors(err.fieldErrors);
      }
      setError(err instanceof Error ? err.message : "Could not save. Try again.");
    }
  }

  return (
    <Modal
      title="Billing details"
      trapFocus
      onClose={onClose}
      footer={(close) => (
        <>
          <Button onClick={close} className="py-2.5 max-md:min-h-[52px] max-md:flex-1">Not now</Button>
          <Button type="submit" form="billing-details" variant="primary" loading={busy} className="py-2.5 max-md:min-h-[52px] max-md:flex-1">
            {next ? "Save and continue" : "Save"}
          </Button>
        </>
      )}
    >
      <form id="billing-details" onSubmit={save} className="space-y-4">
        <p className="text-sm text-text-secondary dark:text-zinc-400">These go on your invoices from Requital. Your shop&apos;s own details do not change.</p>
        <Input label="Name of the business" required minLength={2} maxLength={191} autoComplete="organization" {...field("legalName")} />
        <div className="grid gap-4 md:grid-cols-2">
          <Input label="Email for invoices" type="email" required maxLength={191} autoComplete="email" {...field("email")} />
          <Input label="Second email (optional)" type="email" maxLength={191} {...field("extraEmail")} />
          <Select label="Country" {...field("countryCode")}>
            {Object.entries({ ...COUNTRIES, ...(COUNTRIES[form.countryCode] ? {} : { [form.countryCode]: form.countryCode }) }).map(([code, name]) => (
              <option key={code} value={code}>{name}</option>
            ))}
          </Select>
          <Input label="City" maxLength={100} autoComplete="address-level2" {...field("city")} />
        </div>
        {form.countryCode !== "AE" && (
          <p role="status" className="rounded-xl bg-accent-tint px-4 py-3 text-sm text-accent-text dark:bg-accent/15 dark:text-accent">
            We do not take payments from this country yet. Your store stays open for free.
          </p>
        )}
        <Input label="Address" maxLength={255} autoComplete="street-address" {...field("address")} />
        <Input label="Tax number, TRN (optional)" maxLength={40} {...field("taxId")} />
        {needsCode && <Input label="Code from your authenticator app" required autoComplete="one-time-code" maxLength={32} {...field("code")} />}
        {error && <InlineErrorMessage>{error}</InlineErrorMessage>}
      </form>
    </Modal>
  );
}
