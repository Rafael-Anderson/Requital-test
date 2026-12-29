"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { buying, type BuyingItem, type OrderTemplate } from "@/lib/buying";
import { newLine, readLines, unitIdFor } from "@/lib/buying-lines";
import { useBuyingItems, useLoad, useSuppliers } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import Picker from "@/components/ui/Picker";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import ActionBar from "@/components/phone/ActionBar";
import Frame, { FormError } from "@/components/buying/Frame";
import LinesEditor from "@/components/buying/LinesEditor";
import { HEADING } from "@/components/buying/parts";

const BACK = "/buying/agreements?show=templates";

export default function TemplatePage() {
  return (
    <Suspense>
      <Template />
    </Suspense>
  );
}

function Template() {
  const id = Number(useSearchParams().get("id")) || null;
  const { items, byId, error, reload } = useBuyingItems();
  const list = useLoad(buying.templates, "templates");
  const t = id ? list.data?.find((x) => x.id === id) : undefined;
  const ready = items && (!id || list.data);
  return (
    <Frame title={id ? "Change template" : "New template"} back={BACK}>
      {ready ? id && !t ? <p className="text-sm text-text-muted">This template does not exist any more.</p> : <Form items={byId} t={t} /> : error || list.error ? <LoadFailed what="this template" onRetry={error ? reload : list.reload} /> : <TableSkeleton rows={4} cols={3} />}
    </Frame>
  );
}

function Form({ items, t }: { items: Map<number, BuyingItem>; t?: OrderTemplate }) {
  const router = useRouter();
  const toast = useToast();
  const suppliers = useSuppliers();
  const [supplierId, setSupplierId] = useState(t ? String(t.supplierId) : "");
  const [name, setName] = useState(t?.name ?? "");
  const [note, setNote] = useState(t?.note ?? "");
  const [rows, setRows] = useState(() =>
    t
      ? t.lines.map((l) => {
          const unitId = unitIdFor(items.get(l.ingredientId), l.unitName, l.unitFactor);
          return newLine({ ingredientId: String(l.ingredientId), unitId, quantity: String(unitId || !l.unitName ? l.quantity : l.quantity * l.unitFactor) });
        })
      : [newLine()],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="space-y-5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return setError("Give the template a name.");
        if (!supplierId) return setError("Choose a supplier.");
        const read = readLines(rows, items, { price: "none" });
        if ("error" in read) return setError(read.error);
        setBusy(true);
        setError(null);
        try {
          await buying.saveTemplate({ supplierId: Number(supplierId), name: name.trim(), note: note.trim() || null, lines: read.lines.map(({ ingredientId, unitId, quantity }) => ({ ingredientId, unitId, quantity })) }, t?.id);
          toast("Template saved");
          router.push(BACK);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not save it");
          setBusy(false);
        }
      }}
    >
      <Card>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Input label="Name" value={name} maxLength={120} placeholder="Monday flowers" onChange={(e) => setName(e.target.value)} />
          <Picker label="Supplier" value={supplierId} onChange={setSupplierId} options={(suppliers ?? []).map((s) => ({ value: String(s.id), label: s.name }))} placeholder="Type a name" />
          <Input label="Note for the supplier (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </div>
      </Card>
      <Card>
        <h2 className={`mb-4 ${HEADING}`}>Items</h2>
        <LinesEditor rows={rows} onChange={setRows} items={items} />
      </Card>
      <FormError>{error}</FormError>
      <ActionBar desktop="md:flex md:justify-end">
        <Button type="submit" variant="primary" loading={busy}>
          Save template
        </Button>
      </ActionBar>
    </form>
  );
}
