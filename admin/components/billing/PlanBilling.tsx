"use client";

import { useCallback, useEffect, useState } from "react";
import { CreditCard, FileDown } from "lucide-react";
import ConfirmChoice, { type Choice } from "@/components/billing/ConfirmChoice";
import CancelPlan from "@/components/billing/CancelPlan";
import DetailsForm from "@/components/billing/DetailsForm";
import OrdersThisMonth from "@/components/billing/OrdersThisMonth";
import PlanPicker from "@/components/billing/PlanPicker";
import PlanStatus from "@/components/billing/PlanStatus";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import LoadFailed from "@/components/ui/LoadFailed";
import { useToast } from "@/components/ui/Toast";
import { billing } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { longDate, PLAN_PAGE, type BillingCardInfo, type BillingOverview, type BillingPlan, type PlanPrice } from "@/lib/billing";
import { leaveFor } from "@/lib/page-load";

const H2 = "text-lg font-bold text-text-primary dark:text-zinc-50";
const SUB = "mt-1 text-sm text-text-secondary dark:text-zinc-400";

const COUNTRY = (code: string) => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
};

export default function PlanBilling({ data, reload }: { data: BillingOverview; reload: () => Promise<void> }) {
  const toast = useToast();
  const { user, refreshUser } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  // The plan somebody picked before the billing details were filled in.
  const [details, setDetails] = useState<{ then: Choice | null } | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const after = useCallback(
    async (message?: string) => {
      await reload();
      if (user?.billingLocked) await refreshUser().catch(() => undefined);
      if (message) toast(message);
    },
    [reload, refreshUser, toast, user?.billingLocked],
  );

  // Back from Stripe: ask it now instead of waiting for its message.
  useEffect(() => {
    const back = new URLSearchParams(window.location.search);
    const paid = back.has("paid");
    if (!paid && !back.has("card")) return;
    window.history.replaceState(null, "", PLAN_PAGE);
    billing
      .refresh()
      .then(() => after(paid ? "Payment received. Thank you." : "Your card is changed"))
      .catch(() => undefined);
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(name: string, work: () => Promise<{ url: string } | string>) {
    setBusy(name);
    try {
      const out = await work();
      if (typeof out === "string") await after(out);
      else leaveFor(out.url);
    } catch (e) {
      toast(e instanceof Error ? e.message : "That did not work. Try again.", "error");
      await reload();
    } finally {
      setBusy(null);
    }
  }

  const running = data.kind === "stripe" && data.status !== "cancelled";
  const canChoose = data.canManage && data.canPay && (!running || (data.status === "active" && !data.endsAt));
  const closed = data.status === "suspended" || data.status === "cancelled";
  const canCancel =
    data.canManage && !data.endsAt && data.status !== "cancelled" && (data.kind === "stripe" || data.kind === "trial");

  function pick(plan: BillingPlan, price: PlanPrice) {
    const next: Choice = { plan, price, change: running, leavingLegacy: data.kind === "legacy" };
    if (!running && !data.details.saved) setDetails({ then: next });
    else setChoice(next);
  }

  return (
    <div className="space-y-6 max-md:space-y-4" data-testid="plan-billing">
      {data.testMode && (
        <p role="note" className="rounded-xl bg-warning-bg px-4 py-3 text-sm font-medium text-warning-text dark:bg-amber-950/60 dark:text-amber-200">
          Test mode. No real money is taken on this page.
        </p>
      )}
      <PlanStatus
        data={data}
        busy={busy}
        onPay={() => run("pay", billing.pay)}
        onUndoCancel={() => run("undo", async () => (await billing.undoCancel(), "Your plan carries on"))}
        onUndoChange={() => run("undo", async () => (await billing.undoChange(), "Your plan stays as it is"))}
      />

      {data.kind !== "legacy" && !closed && <OrdersThisMonth usage={data.usage} />}

      {canChoose && data.plans.length > 0 && data.countryCharged && (
        <PlanPicker data={data} running={running} onPick={pick} />
      )}

      {(running || data.details.saved || (data.canManage && data.kind !== "legacy")) && (
        <Card>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className={H2}>Billing details</h2>
              {data.details.saved ? (
                <p className={`${SUB} break-words`}>
                  {data.details.legalName}
                  <br />
                  {[data.details.address, data.details.city, COUNTRY(data.details.countryCode)].filter(Boolean).join(", ")}
                  {data.details.taxId && <><br />TRN {data.details.taxId}</>}
                  <br />
                  {[data.details.email, data.details.extraEmail].filter(Boolean).join(", ")}
                </p>
              ) : (
                <p className={SUB}>The name, address and email on your Requital invoices. We ask for them when you choose a plan.</p>
              )}
            </div>
            {data.canManage && (
              <Button onClick={() => setDetails({ then: null })} className="shrink-0">
                {data.details.saved ? "Edit" : "Add"}
              </Button>
            )}
          </div>
        </Card>
      )}

      {running && <CardOnFile canManage={data.canManage} busy={busy === "card"} onChange={() => run("card", billing.changeCard)} />}

      {data.invoices.length > 0 && (
        <Card>
          <h2 className={H2}>Invoices from Requital</h2>
          <ul className="mt-3 divide-y divide-border dark:divide-white/10">
            {data.invoices.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-text-primary dark:text-zinc-100">
                    <Money amount={i.total} currency={i.currency} />
                  </p>
                  <p className="text-sm text-text-secondary dark:text-zinc-400">
                    {longDate(i.issuedAt)}, {i.paid ? "paid" : "not paid yet"}
                    {i.number && <span className="block">{i.number}</span>}
                  </p>
                </div>
                <Button
                  onClick={() => run(`invoice-${i.id}`, () => billing.invoice(i.id))}
                  loading={busy === `invoice-${i.id}`}
                  aria-label={`Download invoice ${i.number ?? ""} of ${longDate(i.issuedAt)}`}
                  className="shrink-0"
                >
                  <FileDown className="size-4" aria-hidden="true" /> Download
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {canCancel && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className={H2}>Leave Requital</h2>
              <p className={SUB}>One step, no call and no email needed.</p>
            </div>
            <Button onClick={() => setCancelling(true)} className="max-md:w-full">
              Cancel my plan
            </Button>
          </div>
        </Card>
      )}

      {details && (
        <DetailsForm
          details={data.details}
          next={details.then !== null}
          onClose={() => setDetails(null)}
          onSaved={async (saved) => {
            const then = details.then;
            setDetails(null);
            await after(then ? undefined : "Billing details saved");
            if (then && saved.countryCode === "AE") setChoice(then);
          }}
        />
      )}
      {choice && <ConfirmChoice choice={choice} onClose={() => setChoice(null)} onDone={(m) => { setChoice(null); void after(m); }} />}
      {cancelling && <CancelPlan data={data} onClose={() => setCancelling(false)} onDone={() => { setCancelling(false); void after("Your plan is cancelled"); }} />}
    </div>
  );
}

// Its own request: the card lives at Stripe, and a slow answer must not hold up the page.
function CardOnFile({ canManage, busy, onChange }: { canManage: boolean; busy: boolean; onChange: () => void }) {
  const [card, setCard] = useState<BillingCardInfo | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let live = true;
    billing
      .card()
      .then((d) => live && (setCard(d.card), setFailed(false)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [nonce]);
  return (
    <Card>
      <h2 className={H2}>Card</h2>
      {failed ? (
        <LoadFailed what="your card" onRetry={() => { setFailed(false); setNonce((n) => n + 1); }} />
      ) : (
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="flex min-w-0 items-center gap-2.5 text-sm text-text-primary dark:text-zinc-100" aria-busy={card === undefined}>
            <CreditCard className="size-5 shrink-0 text-text-muted dark:text-zinc-400" aria-hidden="true" />
            {card === undefined
              ? "Loading your card"
              : card
                ? <span><span className="capitalize">{card.brand}</span> ending {card.last4}, valid until {String(card.expMonth).padStart(2, "0")}/{card.expYear}</span>
                : "No card saved"}
          </p>
          {canManage && (
            <Button onClick={onChange} loading={busy} className="shrink-0">
              Change card
            </Button>
          )}
        </div>
      )}
      <p className="mt-2 text-sm text-text-faint dark:text-zinc-400">Your card is kept by Stripe, never by Requital.</p>
    </Card>
  );
}
