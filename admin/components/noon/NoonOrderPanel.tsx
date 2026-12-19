"use client";

import { useEffect, useRef, useState } from "react";
import { Truck } from "lucide-react";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/lib/dialogs";
import { cancelNoonShipment, createNoonShipment, getNoonOrderPanel, uploadNoonInvoice } from "@/lib/api";
import type { NoonOrderPanel as Panel } from "@/lib/types";

// "2 days 3 h left", "5 h left", "Overdue by 2 h". Exported for tests.
export function shipByText(iso: string | null, now = Date.now()): { text: string; overdue: boolean; soon: boolean } | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const diff = t - now;
  const abs = Math.abs(diff);
  const h = Math.floor(abs / 3_600_000);
  const d = Math.floor(h / 24);
  const span = d > 0 ? `${d} day${d === 1 ? "" : "s"} ${h % 24} h` : h > 0 ? `${h} h` : `${Math.max(1, Math.floor(abs / 60_000))} min`;
  return diff < 0
    ? { text: `Overdue by ${span}`, overdue: true, soon: false }
    : { text: `${span} left`, overdue: false, soon: diff < 6 * 3_600_000 };
}

const ITEM_LABEL: Record<string, string> = {
  INTEGRATION_ITEM_STATUS_ACKNOWLEDGED: "Accepted",
  INTEGRATION_ITEM_STATUS_SHIPPED: "Shipped",
  INTEGRATION_ITEM_STATUS_OUT_OF_STOCK: "Out of stock",
};

// The noon panel on a noon order: noon's order number, the ship-by countdown,
// the shipment (noon AWB or own courier), the invoice PDF and the cancel state.
export default function NoonOrderPanel({ orderId, canManage }: { orderId: number; canManage: boolean }) {
  const toast = useToast();
  const [info, setInfo] = useState<Panel | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [courier, setCourier] = useState<"noon" | "own">("noon");
  const [courierName, setCourierName] = useState("");
  const [awbNr, setAwbNr] = useState("");
  const [invoiceNr, setInvoiceNr] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    getNoonOrderPanel(orderId)
      .then((i) => live && setInfo(i))
      .catch(() => live && setInfo(null));
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [orderId]);

  if (!info) return null;
  const live = info.shipments.find((s) => s.status === "created") ?? null;
  const due = shipByText(info.estimatedShipBy, now);

  async function run(name: string, fn: () => Promise<Panel>, ok: string) {
    setBusy(name);
    try {
      setInfo(await fn());
      toast(ok);
    } catch (e) {
      toast(e instanceof Error ? e.message : "noon did not accept that", "error");
    } finally {
      setBusy(null);
    }
  }

  async function upload(file: File) {
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      toast("Choose a PDF file", "error");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast("The PDF must be 5 MB or smaller", "error");
      return;
    }
    if (!invoiceNr.trim()) {
      toast("Enter the invoice number first", "error");
      return;
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    await run(
      "invoice",
      () => uploadNoonInvoice(orderId, { pdfBase64: btoa(bin), invoiceNr: invoiceNr.trim(), issuedAt: new Date().toISOString().slice(0, 10) }),
      "Invoice sent to noon",
    );
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">noon order {info.orderNr}</h2>
        {due && (
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
              due.overdue
                ? "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300"
                : due.soon
                  ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                  : "bg-black/5 text-text-secondary dark:bg-white/10"
            }`}
          >
            Ship by: {due.text}
          </span>
        )}
      </div>
      <ul className="mt-3 space-y-1 text-sm">
        {info.items.map((i) => (
          <li key={i.mpItemNr} className="flex justify-between gap-3">
            <span className="truncate" dir="ltr">{i.partnerSku}</span>
            <span className="shrink-0 text-text-secondary">
              {i.mpStatus === "MP_ITEM_STATUS_CANCELLED" ? "Cancelled on noon" : ITEM_LABEL[i.integrationStatus] ?? "Received"}
            </span>
          </li>
        ))}
      </ul>
      {info.cancelRequestedAt && (
        <p className="mt-3 text-sm text-text-secondary">
          {info.cancelSentAt
            ? "Cancelled on noon (items marked out of stock)."
            : info.cancelError
              ? `Cancel not sent to noon yet: ${info.cancelError}`
              : "Cancel is being sent to noon."}
        </p>
      )}

      {live ? (
        <div className="mt-4 space-y-3 border-t border-border dark:border-white/10 pt-4">
          <p className="text-sm">
            <Truck className="inline size-4 me-1.5 -mt-0.5" aria-hidden="true" />
            Shipment {live.integrationShipmentNr} with {live.courier === "noon" ? "noon logistics" : live.courier}, AWB{" "}
            <span dir="ltr">{live.awbNr}</span>
          </p>
          <p className="text-sm text-text-secondary">
            {live.invoiceUploadedAt ? `Invoice ${live.invoiceNr} sent to noon.` : "noon needs the invoice as a PDF."}
          </p>
          {canManage && (
            <div className="flex flex-wrap items-end gap-2">
              <Input label="Invoice number" value={invoiceNr} onChange={(e) => setInvoiceNr(e.target.value)} wrapperClassName="w-44" />
              <input
                ref={fileRef}
                type="file"
                accept="application/pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void upload(f);
                }}
              />
              <Button variant="secondary" loading={busy === "invoice"} onClick={() => fileRef.current?.click()}>
                Upload invoice PDF
              </Button>
              <Button
                variant="secondary"
                loading={busy === "cancel"}
                onClick={async () => {
                  const ok = await confirmDialog({ message: "Cancel this shipment on noon? Its items are cancelled with it.", confirmLabel: "Cancel shipment", destructive: true });
                  if (ok) await run("cancel", () => cancelNoonShipment(orderId), "Shipment cancelled");
                }}
              >
                Cancel shipment
              </Button>
            </div>
          )}
        </div>
      ) : (
        canManage &&
        !info.cancelRequestedAt && (
          <div className="mt-4 space-y-3 border-t border-border dark:border-white/10 pt-4">
            <SegmentedToggle
              value={courier}
              onChange={(v) => setCourier(v as "noon" | "own")}
              options={[
                { value: "noon", label: "noon logistics" },
                { value: "own", label: "Own courier" },
              ]}
            />
            {courier === "own" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input label="Courier" value={courierName} onChange={(e) => setCourierName(e.target.value)} />
                <Input label="AWB number" value={awbNr} onChange={(e) => setAwbNr(e.target.value)} dir="ltr" />
              </div>
            )}
            <Button
              variant="primary"
              loading={busy === "ship"}
              onClick={() => run("ship", () => createNoonShipment(orderId, { courier, courierName, awbNr }), "Shipment created on noon")}
            >
              Create shipment
            </Button>
          </div>
        )
      )}
    </Card>
  );
}
