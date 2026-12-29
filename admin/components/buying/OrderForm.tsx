"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { updatePurchaseOrder } from "@/lib/api";
import { buying, type BuyingItem, type Purchase } from "@/lib/buying";
import { newLine, readLines, unitIdFor, type LineDraft } from "@/lib/buying-lines";
import { useLoad, useStartOutlet, useSuppliers } from "@/lib/useBuying";
import { useAuth } from "@/lib/auth-context";
import { useOutletFilter } from "@/lib/outlet-context";
import { SUPPLIER_CURRENCIES } from "@/lib/types";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import Picker from "@/components/ui/Picker";
import Select from "@/components/ui/Select";
import Textarea from "@/components/ui/Textarea";
import { useToast } from "@/components/ui/Toast";
import ActionBar from "@/components/phone/ActionBar";
import LinesEditor from "@/components/buying/LinesEditor";
import { FormError } from "@/components/buying/Frame";
import { HEADING, NoteList } from "@/components/buying/parts";

// The items come in ready, so a saved line finds its unit again on the first render.
export default function OrderForm({ items, order, supplierId: startSupplier }: { items: Map<number, BuyingItem>; order?: Purchase; supplierId?: number }) {
  const router = useRouter();
  const toast = useToast();
  const { user } = useAuth();
  const { outlets } = useOutletFilter();
  const start = useStartOutlet();
  const suppliers = useSuppliers();
  const [supplierId, setSupplierId] = useState(String(order?.supplierId ?? startSupplier ?? ""));
  const [outlet, setOutlet] = useState<string | null>(order ? String(order.outletId) : null);
  const [currency, setCurrency] = useState("");
  const [expectedAt, setExpectedAt] = useState(order?.expectedAt?.slice(0, 10) ?? "");
  const [notes, setNotes] = useState(order?.notes ?? "");
  const [rows, setRows] = useState<LineDraft[]>(() => (order ? order.lines.map((l) => fromLine(l, items)) : [newLine()]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const branchUser = user?.role === "branch";
  const outletId = outlet ?? (start ? String(start) : "");
  const supplier = suppliers?.find((s) => String(s.id) === supplierId) ?? null;
  const money = order?.currency ?? (currency || supplier?.currency || null);
  const { data: about } = useLoad(() => (supplierId ? buying.supplier(Number(supplierId)) : Promise.resolve(null)), supplierId);
  const chosen = [...new Set(rows.map((r) => Number(r.ingredientId)).filter(Boolean))].sort((a, b) => a - b);
  const { data: notesNow } = useLoad(() => (supplierId || chosen.length ? buying.notes(Number(supplierId) || null, chosen) : Promise.resolve([])), `${supplierId}|${chosen.join(",")}`);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!supplierId) return setError("Choose a supplier.");
    if (!order && !branchUser && !outletId) return setError("Choose the branch that receives the goods.");
    if (!money) return setError("This supplier has no currency yet. Choose one for this order.");
    const read = readLines(rows, items, { price: "optional" });
    if ("error" in read) return setError(read.error);
    setBusy(true);
    setError(null);
    try {
      if (order) {
        await buying.replaceLines(order.id, read.lines);
        await updatePurchaseOrder(order.id, { expectedAt: expectedAt || null, notes: notes.trim() || null });
        toast("Order saved");
        router.push(`/buying/orders/${order.id}`);
        return;
      }
      const po = await buying.createOrder({
        supplierId: Number(supplierId),
        ...(branchUser ? {} : { outletId: Number(outletId) }),
        ...(currency ? { currency } : {}),
        ...(expectedAt ? { expectedAt } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        lines: read.lines,
      });
      toast(`${po.poNumber} saved. Nothing is sent yet.`);
      router.push(`/buying/orders/${po.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the order");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <Card>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {order ? (
            <Input label="Supplier" value={order.supplier?.name ?? ""} disabled />
          ) : (
            <Picker label="Supplier" value={supplierId} onChange={setSupplierId} options={(suppliers ?? []).map((s) => ({ value: String(s.id), label: s.name, hint: s.currency ?? undefined }))} placeholder="Type a name" />
          )}
          {!branchUser && (
            <Select label="Branch that receives" value={outletId} disabled={!!order} onChange={(e) => setOutlet(e.target.value)}>
              <option value="">Choose a branch</option>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          )}
          {order ? (
            <Input label="Currency" value={order.currency} disabled />
          ) : (
            <Select label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              <option value="">{supplier?.currency ? `The supplier's, ${supplier.currency}` : "Choose a currency"}</option>
              {SUPPLIER_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          )}
          <Input label="Expected on" type="date" value={expectedAt} onChange={(e) => setExpectedAt(e.target.value)} />
        </div>
      </Card>

      <NoteList notes={notesNow ?? []} />

      <Card>
        <h2 className={`mb-1 ${HEADING}`}>Items</h2>
        <p className="mb-4 text-sm text-text-muted dark:text-zinc-400">Leave the price empty to use the supplier&apos;s price list. Press Enter to go to the next line.</p>
        <LinesEditor rows={rows} onChange={setRows} items={items} prices={about?.prices} currency={money} withPrice withTax />
      </Card>

      <Card>
        <Textarea label="Note for the supplier (printed on the order)" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Card>

      <FormError>{error}</FormError>
      <ActionBar desktop="md:flex md:justify-end">
        <Button type="submit" variant="primary" loading={busy}>
          {order ? "Save changes" : "Save order"}
        </Button>
      </ActionBar>
    </form>
  );
}

const plain = (n: string | number | null | undefined) => (n === null || n === undefined ? "" : String(Number(n)));

function fromLine(l: Purchase["lines"][number], items: Map<number, BuyingItem>): LineDraft {
  const item = items.get(l.ingredientId ?? 0);
  const unitId = unitIdFor(item, l.unitName, l.unitFactor);
  // The unit was removed since: the same amount in stock units.
  const known = !!unitId || !l.unitName;
  return newLine({
    ingredientId: l.ingredientId ? String(l.ingredientId) : "",
    unitId,
    quantity: String(unitId ? (l.unitQuantity ?? l.quantityOrdered) : l.quantityOrdered),
    price: known ? plain(l.unitPrice ?? l.unitCost) : plain(l.unitCost),
    discount: known && Number(l.discountPercent) ? plain(l.discountPercent) : "",
    tax: plain(l.taxRate),
    ...(l.agreementLineId ? { agreementLineId: l.agreementLineId } : {}),
  });
}
