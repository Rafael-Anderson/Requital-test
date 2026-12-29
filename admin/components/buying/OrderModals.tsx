"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { buying, COST_LABELS, countText, newKey, type Purchase, type PurchaseCost } from "@/lib/buying";
import { smallerProductPhoto } from "@/lib/smaller-photo";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Select from "@/components/ui/Select";
import Textarea from "@/components/ui/Textarea";
import { useToast } from "@/components/ui/Toast";
import { FormError } from "@/components/buying/Frame";
import PhotoField from "@/components/buying/PhotoField";

// A small form in a modal: one place for its waiting, its error and its two buttons.
export function FormModal({
  title,
  save,
  submit,
  done,
  onClose,
  onDone,
  children,
  danger,
}: {
  title: string;
  save: string;
  // Answers what is wrong with the form, or does the work.
  submit: () => Promise<string | void>;
  done: string;
  onClose: () => void;
  onDone: () => void;
  children: ReactNode;
  danger?: boolean;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const wrong = await submit();
      if (wrong) {
        setError(wrong);
        setBusy(false);
        return;
      }
      toast(done);
      onDone();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work. Try again.");
      setBusy(false);
    }
  }
  return (
    <Modal
      onClose={onClose}
      size="sm"
      title={title}
      trapFocus
      footer={(close) => (
        <>
          <Button type="button" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="buying-form" variant={danger ? "danger" : "primary"} loading={busy}>
            {save}
          </Button>
        </>
      )}
    >
      <form id="buying-form" onSubmit={onSubmit} className="space-y-4">
        {children}
        <FormError>{error}</FormError>
      </form>
    </Modal>
  );
}

type Receipt = Purchase["receipts"][number];

// What is still in the books of this receipt, line by line, after what was taken back.
export function leftOnReceipt(receipt: Receipt, all: Receipt[]) {
  return receipt.lines.map((l) => ({
    ...l,
    left: l.quantity + all.flatMap((r) => (r.reversesReceiptId === receipt.id ? r.lines : [])).filter((x) => (x.reversesLineId ? x.reversesLineId === l.id : x.poLineId === l.poLineId)).reduce((s, x) => s - Math.abs(x.quantity), 0),
  }));
}

export function TakeBackModal({ order, receipt, onClose, onDone }: { order: Purchase; receipt: Receipt; onClose: () => void; onDone: () => void }) {
  const lines = leftOnReceipt(receipt, order.receipts).filter((l) => l.left > 0);
  const [counts, setCounts] = useState<Record<number, string>>(() => Object.fromEntries(lines.map((l) => [l.id, String(l.left)])));
  const [reason, setReason] = useState("");
  const [clientKey] = useState(newKey);
  return (
    <FormModal
      title="Take back a receipt"
      save="Take back"
      danger
      done="Taken back out of your stock"
      onClose={onClose}
      onDone={onDone}
      submit={async () => {
        const back = lines.map((l) => ({ lineId: l.id, quantity: Number(counts[l.id] || 0), left: l.left }));
        if (back.some((b) => !Number.isInteger(b.quantity) || b.quantity < 0 || b.quantity > b.left)) return "Each number must be a whole number, not more than what was received.";
        const chosen = back.filter((b) => b.quantity > 0).map(({ lineId, quantity }) => ({ lineId, quantity }));
        if (!chosen.length) return "Enter how many to take back.";
        if (!reason.trim()) return "Say why, so others understand it later.";
        await buying.reverse(order.id, receipt.id, { reason: reason.trim(), clientKey, lines: chosen });
      }}
    >
      <p className="text-sm text-text-muted dark:text-zinc-400">For a receipt typed wrong, or goods that went back. The receipt stays in the list and a second entry takes the goods out of your stock.</p>
      {lines.map((l) => (
        <Input
          key={l.id}
          label={`${order.lines.find((x) => x.id === l.poLineId)?.description ?? "Item"} (${countText(l.left)} received)`}
          type="number"
          min={0}
          max={l.left}
          step={1}
          value={counts[l.id] ?? ""}
          onChange={(e) => setCounts((c) => ({ ...c, [l.id]: e.target.value }))}
        />
      ))}
      <Input label="Why" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Counted wrong, sent back, …" />
    </FormModal>
  );
}

export function CloseShortModal({ order, onClose, onDone }: { order: Purchase; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const missing = order.lines.reduce((s, l) => s + Math.max(0, l.quantityOrdered - l.quantityReceived), 0);
  return (
    <FormModal
      title="Close without the rest"
      save="Close order"
      done="Order closed"
      onClose={onClose}
      onDone={onDone}
      submit={async () => {
        if (!reason.trim()) return "Say why the rest is not coming.";
        await buying.closeShort(order.id, reason.trim());
      }}
    >
      <p className="text-sm text-text-muted dark:text-zinc-400">{countText(missing)} did not come. Closing the order means you do not wait for them any more. It counts as a short delivery for this supplier.</p>
      <Input label="Why" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Supplier has no more stock, …" />
    </FormModal>
  );
}

export function CostModal({ order, onClose, onDone }: { order: Purchase; onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState<PurchaseCost["kind"]>("freight");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [splitBy, setSplitBy] = useState<"value" | "quantity">("value");
  return (
    <FormModal
      title="Add a shared cost"
      save="Add cost"
      done="Cost shared over the items"
      onClose={onClose}
      onDone={onDone}
      submit={async () => {
        const n = Number(amount);
        if (!amount.trim() || !Number.isFinite(n) || n <= 0) return "Enter an amount above zero.";
        await buying.addCost(order.id, { kind, amount: n, splitBy, ...(label.trim() ? { label: label.trim() } : {}) });
      }}
    >
      <p className="text-sm text-text-muted dark:text-zinc-400">Freight or customs makes each item cost more than its price. Share it here to see what an item really costs you.</p>
      <Select label="What for" value={kind} onChange={(e) => setKind(e.target.value as PurchaseCost["kind"])}>
        {(Object.keys(COST_LABELS) as PurchaseCost["kind"][]).map((k) => (
          <option key={k} value={k}>
            {COST_LABELS[k]}
          </option>
        ))}
      </Select>
      <Input label="Description (optional)" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
      <Input label={`Amount without tax (${order.currency})`} type="number" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <div>
        <p className="mb-1.5 text-[13px] font-medium text-text-secondary dark:text-zinc-400">Share it by</p>
        <SegmentedToggle
          value={splitBy}
          onChange={setSplitBy}
          options={[
            { value: "value", label: "Value" },
            { value: "quantity", label: "Quantity" },
          ]}
        />
      </div>
    </FormModal>
  );
}

export function ComplaintModal({ supplierId, poId, onClose, onDone }: { supplierId: number; poId?: number; onClose: () => void; onDone: () => void }) {
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  return (
    <FormModal
      title="Write down a complaint"
      save="Save complaint"
      done="Complaint saved"
      onClose={onClose}
      onDone={onDone}
      submit={async () => {
        if (!text.trim()) return "Write what was wrong.";
        await buying.complain({ supplierId, ...(poId ? { poId } : {}), text: text.trim(), photo: photo ? await smallerProductPhoto(photo) : null });
      }}
    >
      <p className="text-sm text-text-muted dark:text-zinc-400">Only your team sees this. It counts in the supplier&apos;s record; nothing is sent to them.</p>
      <Textarea label="What was wrong" rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
      <PhotoField label="Photo (optional)" file={photo} onChange={setPhoto} />
    </FormModal>
  );
}
