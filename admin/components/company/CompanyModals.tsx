"use client";

import { useState } from "react";
import { sales, type Company, type CompanyAddress, type CompanyPerson } from "@/lib/company-sales";
import { useRegions } from "@/lib/useCompany";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import Textarea from "@/components/ui/Textarea";
import { FormModal } from "@/components/buying/OrderModals";
import { isEmail } from "@/components/company/SendDialog";
import { smallText } from "@/components/company/parts";

type Props = { company: Company; onClose: () => void; onDone: (c: Company) => void };
const t = (s: string | null | undefined) => s?.trim() || null;

export function PersonModal({ company, person, manages, onClose, onDone }: Props & { person?: CompanyPerson; manages: boolean }) {
  const [name, setName] = useState(person?.name ?? "");
  const [role, setRole] = useState(person?.role ?? "");
  const [email, setEmail] = useState(person?.email ?? "");
  const [phone, setPhone] = useState(person?.phone ?? "");
  const [getsInvoices, setGets] = useState(person?.getsInvoices ?? false);
  const [seesMoney, setSees] = useState(person?.seesMoney ?? false);
  const found = person?.found ?? null;
  const [linked, setLinked] = useState(Boolean(person?.account));
  return (
    <FormModal
      title={person ? "Change person" : "Add a person"}
      save="Save"
      done="Saved"
      onClose={onClose}
      onDone={() => {}}
      submit={async () => {
        if (!name.trim()) return "Enter a name.";
        if (email.trim() && !isEmail(email)) return "Enter an email address, or leave it empty.";
        onDone(
          await sales.savePerson(
            company.id,
            { name: name.trim(), role: t(role), email: t(email), phone: t(phone), ...(manages ? { getsInvoices, seesMoney } : {}), ...(person?.account && !linked ? { customerId: null } : found?.proven && linked ? { customerId: found.id } : {}) },
            person?.id,
          ),
        );
      }}
    >
      <Input label="Name" value={name} maxLength={190} onChange={(e) => setName(e.target.value)} />
      <Input label="What they do (optional)" value={role} maxLength={80} placeholder="For example: events manager" onChange={(e) => setRole(e.target.value)} />
      <Input label="Email" type="email" value={email} maxLength={190} onChange={(e) => setEmail(e.target.value)} />
      <Input label="Phone" type="tel" value={phone} maxLength={30} onChange={(e) => setPhone(e.target.value)} />
      {manages && (
        <div className="space-y-3">
          <Checkbox label="Gets the invoices and reminders by email" checked={getsInvoices} onChange={(e) => setGets(e.target.checked)} />
          <Checkbox label="Sees invoices, statement and payments in their account" checked={seesMoney} onChange={(e) => setSees(e.target.checked)} />
          {person?.account && <Checkbox label={`Belongs to the shop account of ${person.account.name}`} checked={linked} onChange={(e) => setLinked(e.target.checked)} />}
          {found?.proven && <Checkbox label={`Give the shop account of ${found.name} access`} checked={linked} onChange={(e) => setLinked(e.target.checked)} />}
        </div>
      )}
      {manages && (
        <p className={smallText}>
          {person?.account || found?.proven
            ? "With access they find their quotes and orders in their account on your shop."
            : found
              ? "There is a shop account with this email, but its owner has not confirmed the email yet. You can give it access after that."
              : "When somebody opens an account on your shop with this email and confirms it, you can give it access here. They then find their quotes and orders there."}
        </p>
      )}
    </FormModal>
  );
}

export function AddressModal({ company, address, onClose, onDone }: Props & { address?: CompanyAddress }) {
  const regions = useRegions();
  const [a, setA] = useState({ label: address?.label ?? "", address: address?.address ?? "", regionId: address?.regionId ?? null, area: address?.area ?? "", receiverName: address?.receiverName ?? "", receiverPhone: address?.receiverPhone ?? "" });
  const set = (change: Partial<typeof a>) => setA((now) => ({ ...now, ...change }));
  return (
    <FormModal
      title={address ? "Change address" : "Add an address"}
      save="Save"
      done="Saved"
      onClose={onClose}
      onDone={() => {}}
      submit={async () => {
        if (!a.label.trim()) return "Give the address a short name, such as Main lobby.";
        if (!a.address.trim()) return "Enter the address.";
        onDone(await sales.saveAddress(company.id, { label: a.label.trim(), address: a.address.trim(), regionId: a.regionId, area: t(a.area), receiverName: t(a.receiverName), receiverPhone: t(a.receiverPhone) }, address?.id));
      }}
    >
      <Input label="Short name" value={a.label} maxLength={80} placeholder="For example: Main lobby" onChange={(e) => set({ label: e.target.value })} />
      <Textarea label="Address" rows={2} value={a.address} maxLength={500} onChange={(e) => set({ address: e.target.value })} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label={regions?.country?.regionLabel ?? "Region"} value={a.regionId ?? ""} onChange={(e) => set({ regionId: Number(e.target.value) || null })}>
          <option value="">Choose</option>
          {regions?.regions.map((r) => (
            <option key={r.id} value={r.id}>
              {r.nameEn}
            </option>
          ))}
        </Select>
        <Input label="Area" value={a.area} maxLength={190} onChange={(e) => set({ area: e.target.value })} />
        <Input label="Who receives it (optional)" value={a.receiverName} maxLength={190} onChange={(e) => set({ receiverName: e.target.value })} />
        <Input label="Their phone" type="tel" value={a.receiverPhone} maxLength={30} onChange={(e) => set({ receiverPhone: e.target.value })} />
      </div>
    </FormModal>
  );
}
