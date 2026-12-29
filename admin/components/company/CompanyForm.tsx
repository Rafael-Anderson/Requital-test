"use client";

import { useState, type FormEvent } from "react";
import { sales, type Company, type CompanyFields, type CompanyKind, type InvoicePolicy, type Language } from "@/lib/company-sales";
import { isAdminOrManager } from "@/lib/access";
import { pos } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useBasics, useLoad } from "@/lib/useBuying";
import { useCompanySettings, useStaff } from "@/lib/useCompany";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Select from "@/components/ui/Select";
import Textarea from "@/components/ui/Textarea";
import ActionBar from "@/components/phone/ActionBar";
import { FormError } from "@/components/company/Frame";
import { HEADING, smallText } from "@/components/company/parts";

const said = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));

// A business, or one person (a wedding). The money part is for whoever runs the shop.
export default function CompanyForm({ company, onSaved }: { company?: Company; onSaved: (c: Company) => void }) {
  const { user } = useAuth();
  const manages = isAdminOrManager(user);
  const shop = useBasics();
  const settings = useCompanySettings();
  const staff = useStaff();
  const { data: lists } = useLoad(() => (manages ? pos.priceLists() : Promise.resolve([])), manages ? "lists" : "none");
  const [f, setF] = useState<Partial<CompanyFields>>(company ?? {});
  const [kind, setKind] = useState<CompanyKind>(company?.kind ?? "company");
  const [days, setDays] = useState(said(company?.paymentDays));
  const [limit, setLimit] = useState(said(company?.creditLimit));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<CompanyFields>) => setF((now) => ({ ...now, ...change }));
  const text = (key: "name" | "legalName" | "trn" | "email" | "phone" | "address" | "notes") => ({ value: f[key] ?? "", onChange: (e: { target: { value: string } }) => set({ [key]: e.target.value }) });
  const business = kind === "company";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.name?.trim()) return setError("Enter a name.");
    if (days && !(Number.isInteger(Number(days)) && Number(days) >= 0)) return setError("Enter the days to pay as a whole number.");
    if (limit && !(Number(limit) >= 0)) return setError("Enter the most they may owe as a number.");
    const t = (s: string | null | undefined) => s?.trim() || null;
    setBusy(true);
    setError(null);
    try {
      onSaved(
        await sales.saveCompany(
          {
            kind,
            name: f.name.trim(),
            legalName: business ? t(f.legalName) : null,
            trn: business ? t(f.trn) : null,
            email: t(f.email),
            phone: t(f.phone),
            address: t(f.address),
            language: f.language ?? null,
            notes: t(f.notes),
            ...(manages
              ? {
                  paymentDays: days === "" ? null : Number(days),
                  creditLimit: limit === "" ? null : Number(limit),
                  priceListId: f.priceListId ?? null,
                  salespersonUserId: f.salespersonUserId ?? null,
                  invoicePolicy: f.invoicePolicy ?? null,
                  monthlyInvoice: f.monthlyInvoice ?? false,
                  noReminders: f.noReminders ?? false,
                }
              : {}),
          },
          company?.id,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save it");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="max-w-3xl space-y-5">
      <Card>
        <div className="mb-4">
          <SegmentedToggle
            value={kind}
            onChange={setKind}
            options={[
              { value: "company", label: "A company" },
              { value: "person", label: "A person" },
            ]}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={business ? "Name you use" : "Name"} maxLength={190} {...text("name")} />
          {business && <Input label="Legal name, for invoices" maxLength={190} {...text("legalName")} />}
          <Input label="Phone" type="tel" maxLength={40} {...text("phone")} />
          <Input label="Email" type="email" maxLength={190} {...text("email")} />
          {business && (
            <div>
              <Input label="Tax number (TRN)" inputMode="numeric" maxLength={30} {...text("trn")} />
              <p className="mt-1.5 text-xs text-text-muted max-md:text-sm dark:text-zinc-400">15 digits in the UAE. We check the form of the number, not whether it is registered.</p>
            </div>
          )}
          <Select label="Language of papers and emails" value={f.language ?? ""} onChange={(e) => set({ language: (e.target.value || null) as Language | null })}>
            <option value="">Your shop&apos;s language</option>
            <option value="en">English</option>
            <option value="ar">Arabic</option>
          </Select>
          <div className="sm:col-span-2">
            <Textarea label="Invoice address" rows={2} maxLength={500} {...text("address")} />
          </div>
        </div>
      </Card>
      {manages && (
        <Card>
          <h2 className={`mb-1 ${HEADING}`}>Paying</h2>
          <p className={`mb-4 ${smallText}`}>Leave a field empty to use what your shop always does.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Days to pay an invoice" type="number" min={0} max={365} step={1} value={days} placeholder={said(settings?.paymentDays)} onChange={(e) => setDays(e.target.value)} />
            <Input label={`The most they may owe (${company?.creditCurrency ?? shop?.currency ?? ""})`} type="number" min={0} step="any" value={limit} placeholder="No limit" onChange={(e) => setLimit(e.target.value)} />
            <Select label="Prices" value={f.priceListId ?? ""} onChange={(e) => set({ priceListId: Number(e.target.value) || null })}>
              <option value="">Your normal prices</option>
              {lists?.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
            <Select label="Salesperson" value={f.salespersonUserId ?? ""} onChange={(e) => set({ salespersonUserId: Number(e.target.value) || null })}>
              <option value="">Nobody</option>
              {staff?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            <Select label="Send an invoice for" value={f.invoicePolicy ?? ""} onChange={(e) => set({ invoicePolicy: (e.target.value || null) as InvoicePolicy | null })}>
              <option value="">What your shop always does</option>
              <option value="ordered">What they ordered, at once</option>
              <option value="delivered">What was delivered, after delivery</option>
            </Select>
          </div>
          <div className="mt-4 space-y-3">
            <Checkbox label="One invoice a month for all their orders" checked={f.monthlyInvoice ?? false} onChange={(e) => set({ monthlyInvoice: e.target.checked })} />
            <Checkbox label="Never send them payment reminders" checked={f.noReminders ?? false} onChange={(e) => set({ noReminders: e.target.checked })} />
          </div>
        </Card>
      )}
      <Card>
        <Textarea label="Notes, only for staff" rows={3} maxLength={2000} {...text("notes")} />
      </Card>
      <FormError>{error}</FormError>
      <ActionBar desktop="md:flex">
        <Button type="submit" variant="primary" loading={busy}>
          {company ? "Save" : business ? "Add company" : "Add person"}
        </Button>
      </ActionBar>
    </form>
  );
}
