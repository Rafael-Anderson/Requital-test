"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, ScanLine } from "lucide-react";
import { ApiError } from "@/lib/api";
import { buying, dayText, localDay, plusDays, standardRate, type BillDetail, type BuyingItem, type OpenLine, type ReadBill } from "@/lib/buying";
import { billTotals, fromBill, fromOrder, fromPaper, newBillLine, paperCheck, readBillLines, type BillDraft } from "@/lib/bill-lines";
import { useBasics, useLoad, useSuppliers } from "@/lib/useBuying";
import { useAuth } from "@/lib/auth-context";
import { useOutletFilter } from "@/lib/outlet-context";
import { confirmDialog } from "@/lib/dialogs";
import { smallerProductPhoto } from "@/lib/smaller-photo";
import { SUPPLIER_CURRENCIES } from "@/lib/types";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import Picker from "@/components/ui/Picker";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Select from "@/components/ui/Select";
import Spinner from "@/components/ui/Spinner";
import Textarea from "@/components/ui/Textarea";
import { useToast } from "@/components/ui/Toast";
import ActionBar from "@/components/phone/ActionBar";
import Money from "@/components/Money";
import BillLines, { type OrderLineInfo } from "@/components/buying/BillLines";
import { FormError } from "@/components/buying/Frame";
import Paper, { type PaperFile } from "@/components/buying/Paper";
import { PhotoButtons } from "@/components/buying/PhotoField";
import { HEADING, smallText } from "@/components/buying/parts";

// A supplier's bill: photographed, uploaded or typed. What the reader found only fills the
// form; a person reads it against the paper and saves it.
export default function BillForm({
  items,
  bill,
  supplierId: startSupplier,
  start,
}: {
  items: Map<number, BuyingItem>;
  bill?: BillDetail;
  supplierId?: number;
  // The lines of the order this bill is for.
  start?: OpenLine[];
}) {
  const router = useRouter();
  const toast = useToast();
  const { user } = useAuth();
  const { outlets } = useOutletFilter();
  const suppliers = useSuppliers();
  const shop = useBasics();
  const [kind, setKind] = useState<"bill" | "credit">(bill?.kind ?? "bill");
  const [supplierId, setSupplierId] = useState(String(bill?.supplierId ?? startSupplier ?? ""));
  const [supplierNumber, setSupplierNumber] = useState(bill?.supplierNumber ?? "");
  const [billDate, setBillDate] = useState(bill?.billDate ?? localDay());
  const [dueDate, setDueDate] = useState(bill?.dueDate ?? "");
  const [currency, setCurrency] = useState(bill?.currency ?? start?.[0]?.currency ?? "");
  // undefined: from the orders on it; null: the whole shop.
  const [outlet, setOutlet] = useState<string>(bill ? (bill.outletId ? String(bill.outletId) : "shop") : "");
  const [note, setNote] = useState(bill?.note ?? "");
  const [rows, setRows] = useState<BillDraft[]>(() => {
    if (bill) return fromBill(bill);
    const lines = (start ?? []).filter((l) => l.toBill > 0);
    return lines.length ? lines.map((l) => newBillLine(fromOrder(l))) : [newBillLine()];
  });
  const [taxOnPaper, setTaxOnPaper] = useState(() => (bill && billTotals(fromBill(bill), bill.currency, "")?.worked !== Number(bill.taxTotal) ? String(Number(bill.taxTotal)) : ""));
  const [totalOnPaper, setTotalOnPaper] = useState("");
  const [files, setFiles] = useState<PaperFile[]>(bill?.files ?? []);
  const [reading, setReading] = useState(false);
  const [read, setRead] = useState<ReadBill | null>(null);
  const [busy, setBusy] = useState<"draft" | "confirm" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const supplier = suppliers?.find((s) => String(s.id) === supplierId);
  const money = currency || supplier?.currency || null;
  const { data: openLines } = useLoad(() => (supplierId ? buying.toBill(Number(supplierId)) : Promise.resolve([])), supplierId);
  const { data: about } = useLoad(() => (supplierId ? buying.supplier(Number(supplierId)) : Promise.resolve(null)), supplierId);
  const open = useMemo(() => [...new Map([...(start ?? []), ...(openLines ?? [])].map((l) => [l.poLineId, l])).values()], [start, openLines]);
  const orders = useMemo(
    () =>
      new Map<number, OrderLineInfo>([
        ...(bill?.lines ?? []).flatMap((l): [number, OrderLineInfo][] => (l.poLineId ? [[l.poLineId, { description: l.description, poNumber: l.poNumber, unitName: l.unitName }]] : [])),
        ...open.map((l): [number, OrderLineInfo] => [l.poLineId, l]),
      ]),
    [bill, open],
  );
  const waiting = [...new Map(open.filter((l) => l.toBill > 0 && !rows.some((r) => r.what === `o:${l.poLineId}`)).map((l) => [l.poId, l.poNumber]))];
  const terms = about?.detail.paymentDays ?? null;
  const totals = billTotals(rows, money, taxOnPaper);
  const check = totals && money ? paperCheck(totals.total, totalOnPaper, money) : null;
  const branchUser = user?.role === "branch";
  const empty = rows.length === 1 && !rows[0].what && !rows[0].price && !rows[0].description;

  function pickSupplier(id: string) {
    setSupplierId(id);
    // The lines of another supplier's orders cannot stay.
    setRows((rs) => rs.map((r) => (r.what.startsWith("o:") ? { ...r, what: "" } : r)));
  }
  function addOrder(poId: number) {
    const more = open.filter((l) => l.poId === poId && l.toBill > 0 && !rows.some((r) => r.what === `o:${l.poLineId}`)).map((l) => newBillLine(fromOrder(l)));
    setRows((rs) => [...(empty ? [] : rs), ...more]);
  }

  async function takePaper(file: File) {
    setReading(true);
    setError(null);
    try {
      const r = await buying.readBill(await smallerProductPhoto(file), Number(supplierId) || null);
      setRead(r);
      setFiles((f) => [...f, r.file]);
      if (!supplierId && r.supplier) setSupplierId(String(r.supplier.id));
      if (r.supplierNumber && !supplierNumber) setSupplierNumber(r.supplierNumber);
      if (r.billDate) setBillDate(r.billDate);
      if (r.currency && !currency && (SUPPLIER_CURRENCIES as readonly string[]).includes(r.currency)) setCurrency(r.currency);
      if (r.total !== null) setTotalOnPaper(String(r.total));
      if (r.tax !== null) setTaxOnPaper(String(r.tax));
      if (r.lines.length && (empty || (start && !bill))) setRows(fromPaper(r));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not take this file");
    } finally {
      setReading(false);
    }
  }

  async function save(confirm: boolean, sameNumberIsFine = false) {
    if (!supplierId) return setError("Choose the supplier.");
    if (!money) return setError("Choose the currency of the bill.");
    const lines = readBillLines(rows);
    if ("error" in lines) return setError(lines.error);
    if (confirm && check && !check.same) {
      const yes = await confirmDialog({ title: "Not the same as the paper", message: "The lines do not come to the total on the paper. Confirm it like this?", confirmLabel: "Confirm anyway", cancelLabel: "Check again" });
      if (!yes) return;
    }
    setBusy(confirm ? "confirm" : "draft");
    setError(null);
    try {
      const tax = taxOnPaper.trim() !== "" && totals && Number(taxOnPaper) !== totals.worked ? { taxTotal: Number(taxOnPaper) } : {};
      const saved = await buying.saveBill(
        {
          supplierId: Number(supplierId),
          ...(branchUser || !outlet ? {} : { outletId: outlet === "shop" ? null : Number(outlet) }),
          kind,
          supplierNumber: supplierNumber.trim() || null,
          billDate,
          ...(dueDate ? { dueDate } : bill ? { dueDate: null } : {}),
          currency: money,
          note: note.trim() || null,
          ...tax,
          lines: lines.lines,
          fileIds: files.map((f) => f.id),
          sameNumberIsFine,
        },
        bill?.id,
      );
      if (confirm) await buying.confirmBill(saved.id, sameNumberIsFine);
      toast(confirm ? `${saved.number} confirmed` : `${saved.number} saved, not confirmed yet`);
      router.push(`/buying/bills/${saved.id}`);
    } catch (e) {
      setBusy(null);
      if (e instanceof ApiError && e.code === "duplicate_bill" && !sameNumberIsFine) {
        const yes = await confirmDialog({ title: "Is this bill here already?", message: `${e.message} Save this one too?`, confirmLabel: "Save it too", cancelLabel: "Go back" });
        if (yes) await save(confirm, true);
        return;
      }
      setError(e instanceof Error ? e.message : "Could not save the bill");
    }
  }

  const word = kind === "credit" ? "credit note" : "bill";
  const paperPart = (
    <Card>
      <h2 className={`mb-1 ${HEADING}`}>The paper</h2>
      {files.length === 0 && <p className={`mb-3 ${smallText}`}>Take a photo or choose the PDF. Requital reads it and fills in the {word}; you check it. You can also type everything.</p>}
      {files.length > 0 && <Paper files={files} className="mb-3 mt-2" />}
      {reading ? (
        <p className="flex min-h-11 items-center gap-2 text-sm font-semibold" role="status">
          <Spinner size="sm" />
          Reading the paper. This can take half a minute.
        </p>
      ) : (
        <PhotoButtons accept="image/*,application/pdf" uploadLabel={files.length ? "Add another file" : "Choose a file"} onFile={(f) => void takePaper(f)} />
      )}
      {read && (
        <div className="mt-3 space-y-1.5 text-sm">
          {read.read && read.lines.length > 0 ? (
            <p className="flex gap-2 text-accent-text dark:text-brand-mint">
              <ScanLine className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              Filled in from the paper. Compare every line before you confirm.
            </p>
          ) : (
            <p className={smallText}>{read.message ?? "No lines could be read, so type them in. The file is kept with the bill."}</p>
          )}
          {!read.supplier && read.supplierNameOnPaper && <p className={smallText}>The paper says &quot;{read.supplierNameOnPaper}&quot;. Choose the supplier yourself.</p>}
          {read.sameNumber && <p className="font-medium text-warning-text dark:text-amber-300">{read.sameNumber.number} already has this number.</p>}
        </div>
      )}
    </Card>
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save(true);
      }}
      className={files.some((f) => !f.isPdf) ? "grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]" : "space-y-5"}
    >
      <div className={files.some((f) => !f.isPdf) ? "xl:sticky xl:top-20 xl:order-2" : ""}>{paperPart}</div>
      <div className="min-w-0 space-y-5">
        <Card>
          <div className="mb-4 max-w-xs">
            <SegmentedToggle
              value={kind}
              onChange={setKind}
              options={[
                { value: "bill", label: "Bill" },
                { value: "credit", label: "Credit note" },
              ]}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Picker label="Supplier" value={supplierId} onChange={pickSupplier} options={(suppliers ?? []).map((s) => ({ value: String(s.id), label: s.name, hint: s.currency ?? undefined }))} placeholder="Type a name" />
            <Input label={`Number on the ${word}`} value={supplierNumber} maxLength={80} onChange={(e) => setSupplierNumber(e.target.value)} />
            <Input label="Date on it" type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} />
            {kind === "bill" && (
              <div>
                <Input label="Pay before" type="date" value={dueDate} min={billDate} onChange={(e) => setDueDate(e.target.value)} />
                {!dueDate && !bill && terms !== null && billDate && <p className="mt-1 text-xs text-text-muted dark:text-zinc-400">Empty: {dayText(plusDays(billDate, terms))}, from the supplier&apos;s terms.</p>}
              </div>
            )}
            <Select label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              <option value="">{supplier?.currency ? `The supplier's, ${supplier.currency}` : "Choose a currency"}</option>
              {SUPPLIER_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            {!branchUser && outlets.length > 1 && (
              <Select label="Branch" value={outlet} onChange={(e) => setOutlet(e.target.value)}>
                {!bill && <option value="">The branch of its order</option>}
                <option value="shop">Whole shop</option>
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            )}
          </div>
        </Card>

        <Card>
          <h2 className={`mb-1 ${HEADING}`}>Lines</h2>
          <p className={`mb-4 ${smallText}`}>Say what each line is for. Press Enter to go to the next line.</p>
          {waiting.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span className={smallText}>Not billed yet:</span>
              {waiting.slice(0, 6).map(([poId, number]) => (
                <Button key={poId} type="button" size="sm" className="max-md:min-h-11" onClick={() => addOrder(poId)}>
                  Fill in {number}
                </Button>
              ))}
            </div>
          )}
          <BillLines rows={rows} onChange={setRows} items={items} open={open} orders={orders} currency={money} rate={standardRate(shop?.countryCode)} />

          <div className="mt-6 grid gap-5 border-t border-border-light pt-5 sm:grid-cols-2 dark:border-white/10">
            <div className="grid grid-cols-2 items-end gap-3">
              <Input label="Tax on the paper" type="number" min={0} step="any" value={taxOnPaper} placeholder={totals ? String(totals.worked) : ""} onChange={(e) => setTaxOnPaper(e.target.value)} />
              <Input label="Total on the paper" type="number" min={0} step="any" value={totalOnPaper} onChange={(e) => setTotalOnPaper(e.target.value)} />
              {check && money && (
                <p className={`col-span-2 flex items-start gap-2 text-sm font-medium ${check.same ? "text-accent-text dark:text-brand-mint" : "text-warning-text dark:text-amber-300"}`}>
                  {check.same ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
                  {check.same ? (
                    "The lines come to the total on the paper."
                  ) : (
                    <span>
                      The paper says <Money amount={Math.abs(check.off)} currency={money} /> {check.off > 0 ? "more" : "less"} than these lines.
                    </span>
                  )}
                </p>
              )}
            </div>
            {totals && money && (
              <dl className="w-full space-y-1 text-sm tabular-nums sm:ms-auto sm:max-w-64">
                {[
                  ["Before tax", totals.goods],
                  ["Tax", totals.tax],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between text-text-secondary dark:text-zinc-300">
                    <dt>{k}</dt>
                    <dd>
                      <Money amount={v as number} currency={money} />
                    </dd>
                  </div>
                ))}
                <div className="flex justify-between border-t border-border pt-1.5 text-base font-bold text-text-primary dark:border-white/10 dark:text-zinc-50">
                  <dt>Total</dt>
                  <dd>
                    <Money amount={totals.total} currency={money} />
                  </dd>
                </div>
              </dl>
            )}
          </div>
        </Card>
        <Card>
          <Textarea label="Note for your team (optional)" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Card>
        <FormError>{error}</FormError>
        <ActionBar desktop="md:flex md:justify-end md:gap-2">
          <Button type="button" loading={busy === "draft"} disabled={!!busy} onClick={() => void save(false)}>
            Save for later
          </Button>
          <Button type="submit" variant="primary" loading={busy === "confirm"} disabled={!!busy}>
            Save and confirm
          </Button>
        </ActionBar>
      </div>
    </form>
  );
}
