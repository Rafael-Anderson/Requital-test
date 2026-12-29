"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { buying, localDay, plusDays, type BuyingItem } from "@/lib/buying";
import { newLine, readLines } from "@/lib/buying-lines";
import { useBuyingItems, useSuppliers } from "@/lib/useBuying";
import { SUPPLIER_CURRENCIES } from "@/lib/types";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import Picker from "@/components/ui/Picker";
import Select from "@/components/ui/Select";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import ActionBar from "@/components/phone/ActionBar";
import Frame, { FormError } from "@/components/buying/Frame";
import LinesEditor from "@/components/buying/LinesEditor";
import { HEADING, smallText } from "@/components/buying/parts";

export default function NewAgreementPage() {
  const { items, byId, error, reload } = useBuyingItems();
  return (
    <Frame title="New agreement" back="/buying/agreements">
      {items ? <Form items={byId} /> : error ? <LoadFailed what="your items" onRetry={reload} /> : <TableSkeleton rows={4} cols={4} />}
    </Frame>
  );
}

function Form({ items }: { items: Map<number, BuyingItem> }) {
  const router = useRouter();
  const toast = useToast();
  const suppliers = useSuppliers();
  const [supplierId, setSupplierId] = useState("");
  const [title, setTitle] = useState("");
  const [currency, setCurrency] = useState("");
  const [startsOn, setStartsOn] = useState(localDay());
  const [endsOn, setEndsOn] = useState(plusDays(localDay(), 90));
  const [note, setNote] = useState("");
  const [rows, setRows] = useState(() => [newLine()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supplier = suppliers?.find((s) => String(s.id) === supplierId);
  const money = currency || supplier?.currency || null;

  return (
    <form
      className="space-y-5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!supplierId) return setError("Choose a supplier.");
        if (!money) return setError("Choose the currency of the agreed prices.");
        const read = readLines(rows, items, { price: "needed" });
        if ("error" in read) return setError(read.error);
        setBusy(true);
        setError(null);
        try {
          await buying.createAgreement({
            supplierId: Number(supplierId),
            title: title.trim() || null,
            currency: money,
            startsOn,
            endsOn,
            note: note.trim() || null,
            lines: read.lines.map((l) => ({ ingredientId: l.ingredientId, unitId: l.unitId, quantity: l.quantity, price: l.unitPrice! })),
          });
          toast("Agreement saved");
          router.push("/buying/agreements");
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not save it");
          setBusy(false);
        }
      }}
    >
      <Card>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Picker label="Supplier" value={supplierId} onChange={setSupplierId} options={(suppliers ?? []).map((s) => ({ value: String(s.id), label: s.name, hint: s.currency ?? undefined }))} placeholder="Type a name" />
          <Input label="Name (optional)" value={title} maxLength={120} placeholder="Roses for spring" onChange={(e) => setTitle(e.target.value)} />
          <Select label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            <option value="">{supplier?.currency ? `The supplier's, ${supplier.currency}` : "Choose a currency"}</option>
            {SUPPLIER_CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <Input label="From" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
          <Input label="Until" type="date" value={endsOn} min={startsOn} onChange={(e) => setEndsOn(e.target.value)} />
          <Input label="Note (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </div>
      </Card>
      <Card>
        <h2 className={`mb-1 ${HEADING}`}>What you agreed</h2>
        <p className={`mb-4 ${smallText}`}>The total quantity for the whole period, and the price for one.</p>
        <LinesEditor rows={rows} onChange={setRows} items={items} currency={money} withPrice priceLabel="Agreed price" />
      </Card>
      <FormError>{error}</FormError>
      <ActionBar desktop="md:flex md:justify-end">
        <Button type="submit" variant="primary" loading={busy}>
          Save agreement
        </Button>
      </ActionBar>
    </form>
  );
}
