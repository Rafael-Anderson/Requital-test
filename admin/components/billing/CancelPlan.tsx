"use client";

import { useState } from "react";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import Modal from "@/components/ui/Modal";
import Textarea from "@/components/ui/Textarea";
import { billing } from "@/lib/api";
import { longDate, type BillingOverview } from "@/lib/billing";

export default function CancelPlan({ data, onClose, onDone }: { data: BillingOverview; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const until = data.kind === "trial" ? (data.status === "trialing" ? data.trialEndsAt : null) : (data.nextPayment?.date ?? null);
  const debt = data.invoices.find((i) => !i.paid && i.amountDue > 0);

  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      await billing.cancel(reason.trim() || undefined);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work. Try again.");
      setBusy(false);
    }
  }

  return (
    <Modal
      size="sm"
      trapFocus
      title="Cancel your plan"
      onClose={onClose}
      footer={(close) => (
        <>
          <Button onClick={close} className="py-2.5 max-md:min-h-[52px] max-md:flex-1">Keep my plan</Button>
          <Button variant="danger" onClick={cancel} loading={busy} className="py-2.5 max-md:min-h-[52px] max-md:flex-1">Cancel plan</Button>
        </>
      )}
    >
      <div className="space-y-3 text-[15px] leading-relaxed">
        {until ? (
          <p>Your store stays online until <b>{longDate(until)}</b>. Nothing more is charged. You can change your mind until that day.</p>
        ) : (
          <p>
            Your store goes offline now. Nothing more is charged
            {debt && data.kind === "stripe" ? <>, and the open bill of <Money amount={debt.amountDue} currency={debt.currency} /> is dropped</> : null}.
          </p>
        )}
        <p className="text-text-secondary dark:text-zinc-300">We keep your data for at least 90 days after that. You can sign in, download it, or come back.</p>
        <Textarea label="Why are you leaving? (optional)" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        {error && <InlineErrorMessage>{error}</InlineErrorMessage>}
      </div>
    </Modal>
  );
}
