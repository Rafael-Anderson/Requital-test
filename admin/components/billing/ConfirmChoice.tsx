"use client";

import { useEffect, useState } from "react";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Checkbox from "@/components/ui/Checkbox";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import LoadFailed from "@/components/ui/LoadFailed";
import Modal from "@/components/ui/Modal";
import { ApiError, billing } from "@/lib/api";
import { featureName, longDate, plusInterval, type BillingChangePreview, type BillingPlan, type PlanPrice } from "@/lib/billing";
import { leaveFor } from "@/lib/page-load";

export interface Choice {
  plan: BillingPlan;
  price: PlanPrice;
  // True: from one paid plan to another. False: the first payment, on Stripe's page.
  change: boolean;
  leavingLegacy: boolean;
}

function Line({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 py-2 text-[15px] ${strong ? "border-t border-border pt-3 font-bold dark:border-white/10" : "text-text-secondary dark:text-zinc-300"}`}>
      <dt>{label}</dt>
      <dd className="text-end tabular-nums">{children}</dd>
    </div>
  );
}

// The last look before money moves: the exact amount, the day, and what comes after.
export default function ConfirmChoice({ choice, onClose, onDone }: { choice: Choice; onClose: () => void; onDone: (message: string) => void }) {
  const { plan, price, change } = choice;
  const [preview, setPreview] = useState<BillingChangePreview | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState(false);

  useEffect(() => {
    if (!change) return;
    let live = true;
    billing
      .preview(price.id)
      .then((p) => live && (setPreview(p), setFailed(null)))
      .catch((e: unknown) => live && setFailed(e instanceof ApiError && e.status < 500 ? e.message : ""));
    return () => {
      live = false;
    };
  }, [change, price.id, nonce]);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      if (!change) {
        leaveFor((await billing.checkout(price.id, agreed)).url);
        return;
      }
      const out = await billing.change({
        planPriceId: price.id,
        prorationDate: preview!.prorationDate,
        expectedTotal: preview!.dueNow?.total,
      });
      if (out.result === "pay") {
        if (out.url) return leaveFor(out.url);
        onDone("Your card did not work. Your old plan stays until the payment is made.");
      } else onDone(preview!.starts === "now" ? `You are on ${plan.name} now` : `You change to ${plan.name} on ${longDate(preview!.date)}`);
    } catch (e) {
      if (e instanceof ApiError && e.code === "look_again") {
        setPreview(null);
        setNonce((n) => n + 1);
      }
      setError(e instanceof Error ? e.message : "That did not work. Try again.");
    }
    setBusy(false);
  }

  const every = price.interval === "year" ? "year" : "month";
  const total = <Money amount={price.total} currency={price.currency} />;
  const now = change ? preview?.dueNow : price;
  const ready = change ? !!preview : !choice.leavingLegacy || agreed;
  const later = preview?.starts === "period_end";
  return (
    <Modal
      size="sm"
      trapFocus
      title={change ? `Change to ${plan.name}` : `Choose ${plan.name}`}
      onClose={onClose}
      footer={(close) => (
        <>
          <Button onClick={close} className="py-2.5 max-md:min-h-[52px] max-md:flex-1">Not now</Button>
          <Button variant="primary" onClick={confirm} loading={busy} disabled={!ready} className="py-2.5 max-md:min-h-[52px] max-md:flex-1">
            {!change ? "Go to payment" : later ? "Confirm change" : "Pay and change"}
          </Button>
        </>
      )}
    >
      {change && failed !== null ? (
        failed ? <p role="alert" className="py-4 text-[15px]">{failed}</p> : <LoadFailed what="the amount" onRetry={() => { setFailed(null); setNonce((n) => n + 1); }} />
      ) : change && !preview ? (
        <p role="status" className="py-8 text-center text-[15px] text-text-secondary dark:text-zinc-400">Working out the exact amount</p>
      ) : (
        <div className="space-y-4 text-[15px] leading-relaxed">
          {later ? (
            <dl>
              <Line label="To pay today">Nothing</Line>
              <Line label="Starts on">{longDate(preview!.date)}</Line>
              <Line label="You pay then" strong>{total}</Line>
            </dl>
          ) : (
            now && (
              <dl>
                <Line label={change ? "Rest of this period, less what you already paid" : `${plan.name}, one ${every}`}><Money amount={now.subtotal} currency={now.currency} /></Line>
                {now.tax !== 0 && <Line label={`VAT ${price.taxPercent}%`}><Money amount={now.tax} currency={now.currency} /></Line>}
                <Line label="To pay today" strong><Money amount={now.total} currency={now.currency} /></Line>
              </dl>
            )
          )}
          <p className="text-text-secondary dark:text-zinc-300">
            {later ? "After that" : "Then"} you pay {total} every {every}
            {!later && <>, next on {longDate(preview?.nextDate ?? plusInterval(new Date(), price.interval))}</>}, until you cancel. You can cancel on this page at any time.
          </p>
          {preview && preview.losing.length > 0 && (
            <p className="rounded-xl bg-warning-bg px-4 py-3 text-warning-text dark:bg-amber-950/60 dark:text-amber-200">
              {plan.name} does not include: {preview.losing.map(featureName).join(", ")}.
            </p>
          )}
          {choice.leavingLegacy && (
            <div className="rounded-xl bg-warning-bg px-4 py-3 text-warning-text dark:bg-amber-950/60 dark:text-amber-200">
              <p className="mb-2">Your store is free today and can stay free. After you pay you cannot go back to the free plan.</p>
              <Checkbox label="I give up my free plan" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            </div>
          )}
          {!change && <p className="text-sm text-text-faint dark:text-zinc-400">You enter your card on a secure page from Stripe. Nothing is charged before that.</p>}
        </div>
      )}
      {error && <div className="mt-4"><InlineErrorMessage>{error}</InlineErrorMessage></div>}
    </Modal>
  );
}
