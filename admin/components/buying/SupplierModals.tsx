"use client";

import { useState, type FormEvent } from "react";
import { FileUp } from "lucide-react";
import { buying, type BuyingItem, type SupplierPaperDetail, type SupplierPrice, unitText } from "@/lib/buying";
import { unitIdFor } from "@/lib/buying-lines";
import { SUPPLIER_CURRENCIES } from "@/lib/types";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import Picker from "@/components/ui/Picker";
import Select from "@/components/ui/Select";
import Textarea from "@/components/ui/Textarea";
import { useToast } from "@/components/ui/Toast";
import { FormError } from "@/components/buying/Frame";
import { itemOptions } from "@/components/buying/LinesEditor";
import { FormModal } from "@/components/buying/OrderModals";

const text = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v));

export interface PriceStart {
  ingredientId: number;
  price?: string | null;
  supplierSku?: string | null;
  leadTimeDays?: number | null;
}

export function PriceModal({ supplierId, currency: usual, price, start, items, onClose, onDone }: { supplierId: number; currency: string | null; price?: SupplierPrice; start?: PriceStart; items: Map<number, BuyingItem>; onClose: () => void; onDone: () => void }) {
  const [ingredientId, setIngredientId] = useState(text(price?.ingredientId ?? start?.ingredientId));
  const item = items.get(Number(ingredientId));
  const [unitId, setUnitId] = useState(price ? unitIdFor(items.get(price.ingredientId), price.unitName, price.unitFactor) : "");
  const [amount, setAmount] = useState(price ? String(Number(price.price)) : start?.price ? String(Number(start.price)) : "");
  const [min, setMin] = useState(text(price?.minQuantity ?? 1));
  const [discount, setDiscount] = useState(price && Number(price.discountPercent) ? String(Number(price.discountPercent)) : "");
  const [currency, setCurrency] = useState(price?.currency ?? usual ?? "");
  const [lead, setLead] = useState(text(price ? price.leadTimeDays : start?.leadTimeDays));
  const [from, setFrom] = useState(price?.validFrom ?? "");
  const [to, setTo] = useState(price?.validTo ?? "");
  const [sku, setSku] = useState(price?.supplierSku ?? start?.supplierSku ?? "");
  const unit = item?.units.find((u) => String(u.id) === unitId)?.name ?? item?.unit ?? "piece";
  return (
    <FormModal
      title={price ? "Change price" : "Add price"}
      save="Save price"
      done="Price saved"
      onClose={onClose}
      onDone={onDone}
      submit={async () => {
        if (!ingredientId) return "Choose an item.";
        if (!amount.trim() || !(Number(amount) >= 0)) return "Enter the price.";
        if (!Number.isInteger(Number(min)) || Number(min) < 1) return "The quantity it starts from must be a whole number, 1 or more.";
        if (!currency) return "Choose the currency.";
        await buying.savePrice(
          supplierId,
          {
            ingredientId: Number(ingredientId),
            unitId: unitId ? Number(unitId) : null,
            minQuantity: Number(min),
            price: Number(amount),
            discountPercent: Number(discount) || 0,
            currency,
            leadTimeDays: lead.trim() ? Number(lead) : null,
            validFrom: from || null,
            validTo: to || null,
            supplierSku: sku.trim() || null,
          },
          price?.id,
        );
      }}
    >
      {price ? (
        <Input label="Item" value={price.itemName} disabled />
      ) : (
        <Picker
          label="Item"
          value={ingredientId}
          onChange={(v) => {
            setIngredientId(v);
            setUnitId("");
          }}
          options={itemOptions([...items.values()])}
          placeholder="Type a name"
        />
      )}
      <div className="grid grid-cols-2 gap-3">
        <Select label="Sold by" value={unitId} onChange={(e) => setUnitId(e.target.value)} disabled={!item}>
          <option value="">{item?.unit ?? "Unit"}</option>
          {item?.units.map((u) => (
            <option key={u.id} value={u.id}>
              {unitText(u.name, u.factor)}
            </option>
          ))}
        </Select>
        <Input label={`From quantity (${unit})`} type="number" min={1} step={1} value={min} onChange={(e) => setMin(e.target.value)} />
        <Input label={`Price for one ${unit}`} type="number" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <Select label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
          <option value="">Choose</option>
          {SUPPLIER_CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
        <Input label="Discount %" type="number" min={0} max={100} step="any" value={discount} onChange={(e) => setDiscount(e.target.value)} />
        <Input label="Delivery days" type="number" min={0} step={1} value={lead} onChange={(e) => setLead(e.target.value)} />
        <Input label="Valid from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <Input label="Valid to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
      </div>
      <Input label="The supplier's own code" value={sku} maxLength={80} onChange={(e) => setSku(e.target.value)} />
      <p className="text-sm text-text-muted dark:text-zinc-400">For a lower price from a larger quantity, add the item again with that quantity.</p>
    </FormModal>
  );
}

const countries = ["AE", "SA", "KW", "BH", "OM", "QA", "NL", "KE", "EC", "CO", "IN", "CN", "TR", "ET", "ZA", "GB", "DE", "FR", "IT", "TH", "MY", "US"];
const countryNames = new Intl.DisplayNames(["en"], { type: "region" });
export const countryName = (code: string) => countryNames.of(code) ?? code;

export function DetailsModal({ supplierId, name, detail, bank, onClose, onDone }: { supplierId: number; name: string; detail: SupplierPaperDetail; bank: boolean; onClose: () => void; onDone: () => void }) {
  const [taxNumber, setTaxNumber] = useState(detail.taxNumber ?? "");
  const [country, setCountry] = useState(detail.countryCode ?? "");
  const [address, setAddress] = useState(detail.address ?? "");
  const [days, setDays] = useState(text(detail.paymentDays));
  const [bankName, setBankName] = useState(detail.bankName ?? "");
  const [accountName, setAccountName] = useState(detail.accountName ?? "");
  const [iban, setIban] = useState(detail.iban ?? "");
  const [swift, setSwift] = useState(detail.swift ?? "");
  return (
    <FormModal
      title={`Tax and payment details of ${name}`}
      save="Save details"
      done="Details saved"
      onClose={onClose}
      onDone={onDone}
      submit={async () => {
        await buying.saveSupplier(supplierId, {
          taxNumber: taxNumber.trim() || null,
          countryCode: country || null,
          address: address.trim() || null,
          paymentDays: days.trim() ? Number(days) : null,
          ...(bank ? { bankName: bankName.trim() || null, accountName: accountName.trim() || null, iban: iban.trim() || null, swift: swift.trim() || null } : {}),
        });
      }}
    >
      <Input label="Tax number (TRN)" value={taxNumber} maxLength={30} inputMode="numeric" onChange={(e) => setTaxNumber(e.target.value)} />
      <Select label="Country" value={country} onChange={(e) => setCountry(e.target.value)}>
        <option value="">Choose a country</option>
        {[...new Set([...countries, ...(country ? [country] : [])])].map((c) => (
          <option key={c} value={c}>
            {countryName(c)}
          </option>
        ))}
      </Select>
      <Textarea label="Address" rows={2} maxLength={500} value={address} onChange={(e) => setAddress(e.target.value)} />
      <Input label="Pay within how many days" type="number" min={0} max={365} step={1} value={days} onChange={(e) => setDays(e.target.value)} />
      {bank && (
        <>
          <p className="rounded-xl bg-warning-bg px-3.5 py-2.5 text-sm text-warning-text dark:bg-amber-500/15 dark:text-amber-300">Got a new account number by email? Call somebody you know at the supplier before you change it. This is a common way to steal a payment.</p>
          <Input label="Bank" value={bankName} maxLength={120} onChange={(e) => setBankName(e.target.value)} />
          <Input label="Name on the account" value={accountName} maxLength={191} onChange={(e) => setAccountName(e.target.value)} />
          <Input label="IBAN or account number" value={iban} maxLength={40} autoComplete="off" onChange={(e) => setIban(e.target.value)} />
          <Input label="SWIFT" value={swift} maxLength={20} autoComplete="off" onChange={(e) => setSwift(e.target.value)} />
        </>
      )}
    </FormModal>
  );
}

export function ImportPricesModal({ supplierId, onClose, onDone }: { supplierId: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [answer, setAnswer] = useState<{ rows: number; problems: { row: number; text: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(f: File, save: boolean) {
    setBusy(true);
    setError(null);
    try {
      const r = await buying.importPrices(supplierId, f, save);
      setAnswer(r);
      if (r.saved) {
        toast(`${r.rows} prices saved`);
        onDone();
        onClose();
      }
    } catch (e) {
      setAnswer(null);
      setError(e instanceof Error ? e.message : "Could not read this file");
    } finally {
      setBusy(false);
    }
  }
  const ready = file && answer && !answer.problems.length && answer.rows > 0;
  return (
    <Modal
      onClose={onClose}
      size="sm"
      title="Import prices"
      trapFocus
      footer={(close) => (
        <>
          <Button type="button" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="import-prices" variant="primary" disabled={!ready} loading={busy}>
            {ready ? `Save ${answer.rows} prices` : "Save prices"}
          </Button>
        </>
      )}
    >
      <form
        id="import-prices"
        className="space-y-4"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (file) void run(file, true);
        }}
      >
        <p className="text-sm text-text-muted dark:text-zinc-400">Export the list first: it is also the template. Change it in a spreadsheet, save it as CSV and bring it back here. Prices that are in the file replace the same ones in the list; others stay.</p>
        <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-border px-3 py-4 text-sm font-semibold focus-within:ring-[3px] focus-within:ring-accent/30 hover:border-accent dark:border-white/20">
          <FileUp className="size-4" aria-hidden="true" />
          {file ? file.name : "Choose the CSV file"}
          <input
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              setFile(f);
              void run(f, false);
            }}
          />
        </label>
        {answer && answer.problems.length > 0 && (
          <div className="text-sm">
            <p className="font-semibold text-danger-text dark:text-red-300">Nothing is saved yet. Correct these rows and choose the file again:</p>
            <ul className="mt-1.5 max-h-56 space-y-1 overflow-y-auto">
              {answer.problems.map((p, i) => (
                <li key={i}>
                  Row {p.row}: {p.text}
                </li>
              ))}
            </ul>
          </div>
        )}
        {ready && <p className="text-sm font-medium text-accent-text dark:text-brand-mint">{answer.rows} prices look right.</p>}
        <FormError>{error}</FormError>
      </form>
    </Modal>
  );
}
