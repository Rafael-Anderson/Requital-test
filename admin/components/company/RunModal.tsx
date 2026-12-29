"use client";

import { useState } from "react";
import { dayText } from "@/lib/buying";
import { askLimits } from "@/lib/company-limits";
import { contentProblem, sales, tidy, type RunView, type StandingList, type StandingRun } from "@/lib/company-sales";
import { useLoad } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import LoadFailed from "@/components/ui/LoadFailed";
import Modal from "@/components/ui/Modal";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import BillSummary from "@/components/company/BillSummary";
import DeliveryFields from "@/components/company/DeliveryFields";
import { FormError } from "@/components/company/Frame";
import QuoteLines from "@/components/company/QuoteLines";
import { HEADING, smallText } from "@/components/company/parts";
import { usePreview } from "@/components/company/usePreview";

// One day of a repeating order, before it is made. A change here is for this day only.
export default function RunModal({ run, onClose, onDone }: { run: StandingRun; onClose: () => void; onDone: (d: StandingList) => void }) {
  const { data, error, reload } = useLoad(() => sales.run(run.id), String(run.id));
  if (data) return <Form v={data} title={`${run.company.name}, ${dayText(run.runOn)}`} onClose={onClose} onDone={onDone} />;
  return (
    <Modal onClose={onClose} size="lg" title={run.name} trapFocus>
      {error ? <LoadFailed what="this order" onRetry={reload} /> : <TableSkeleton rows={3} cols={3} />}
    </Modal>
  );
}

function Form({ v, title, onClose, onDone }: { v: RunView; title: string; onClose: () => void; onDone: (d: StandingList) => void }) {
  const toast = useToast();
  const [content, setContent] = useState(v.content);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { priced } = usePreview(v.companyId, v.outletId, content, v);
  const set = (change: Partial<typeof content>) => {
    setTouched(true);
    setContent((c) => ({ ...c, ...change }));
  };
  async function confirm() {
    const clean = tidy(content);
    const wrong = contentProblem(clean) ?? (clean.lines.length ? null : "Add at least one item, or skip this day.");
    if (wrong) return setError(wrong);
    setBusy(true);
    setError(null);
    try {
      const next = await askLimits((allow) => sales.confirmRun(v.id, { ...allow, ...(touched ? { content: clean } : {}) }));
      if (next) {
        toast("Order made");
        onDone(next);
        return onClose();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The order could not be made");
    }
    setBusy(false);
  }
  return (
    <Modal
      onClose={onClose}
      size="lg"
      title={title}
      trapFocus
      tall
      footer={(close) => (
        <>
          <Button type="button" onClick={close}>
            Not now
          </Button>
          <Button type="button" variant="primary" loading={busy} onClick={() => void confirm()}>
            Confirm and make the order
          </Button>
        </>
      )}
    >
      <div className="space-y-6">
        <p className={smallText}>
          {v.name}. A change here is for this day only.
        </p>
        <QuoteLines plain lines={content.lines} onChange={(lines) => set({ lines })} priced={priced?.content ?? null} currency={priced?.bill?.currency ?? null} outletId={v.outletId} />
        <div>
          <h3 className={`mb-3 ${HEADING}`}>{content.orderType === "pickup" ? "Pickup" : "Delivery"}</h3>
          <DeliveryFields value={content} onChange={set} pickup={content.orderType === "pickup"} noDate />
        </div>
        <div className="max-w-sm">
          <BillSummary priced={priced} content={content} />
        </div>
        <FormError>{error}</FormError>
      </div>
    </Modal>
  );
}
