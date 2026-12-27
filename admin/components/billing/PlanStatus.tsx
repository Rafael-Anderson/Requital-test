import type { ReactNode } from "react";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import { daysLeft, inDays, longDate, type BillingOverview } from "@/lib/billing";

interface Words {
  title: string;
  lines: ReactNode[];
  action?: { label: string; run: () => void; name: string };
}

function words(d: BillingOverview, on: { pay: () => void; undoCancel: () => void; undoChange: () => void }): Words {
  const name = d.plan?.name ?? "";
  const debt = d.invoices.find((i) => !i.paid && i.amountDue > 0);
  const owed = debt && <Money key="owed" amount={debt.amountDue} currency={debt.currency} />;
  const pay = { label: "Pay now", run: on.pay, name: "pay" };
  const nobodyPays = !d.details.countryCode
    ? "Tell us your country in the billing details below to see the plans. Your store stays open."
    : !d.countryCharged
    ? "We do not take payments from your country yet. Your store stays open for free, and we will write to you before that changes."
    : "Plans are not on sale in your currency yet. Your store stays open for free.";
  if (d.kind === "legacy")
    return {
      title: "Your plan is free",
      lines: ["You joined before plans existed, so your store stays free with everything included. You do not have to do anything."],
    };
  if (d.status === "cancelled")
    return {
      title: "Your plan has ended",
      lines: [
        "Your store is offline.",
        d.dataKeptUntil && `We keep your data until at least ${longDate(d.dataKeptUntil)}. You can download it, or choose a plan to come back.`,
      ],
    };
  if (d.kind === "trial" || d.kind === "comp") {
    const free = d.kind === "comp" ? `${name}, free from Requital` : "Your free trial";
    if (d.status === "suspended")
      return { title: "Your store is offline", lines: ["Your free time is over. Choose a plan and your store is back at once. Nothing is deleted."] };
    if (!d.canPay) return { title: free, lines: [nobodyPays] };
    if (d.status === "past_due")
      return {
        title: "Your free time is over",
        lines: [d.offlineAt && `Your store is still online. Choose a plan before ${longDate(d.offlineAt)} to keep it that way. Nothing is charged until you do.`],
      };
    if (d.endsAt)
      return {
        title: `Your store closes on ${longDate(d.endsAt)}`,
        lines: ["You cancelled your free trial. You can still change your mind."],
        action: { label: "Keep my trial", run: on.undoCancel, name: "undo" },
      };
    if (!d.trialEndsAt) return { title: free, lines: ["You do not have to pay anything."] };
    return {
      title: `${free} ends ${inDays(daysLeft(d.trialEndsAt))}`,
      lines: [`It ends on ${longDate(d.trialEndsAt)}. No card is needed until then, and nothing is charged unless you choose a plan.`],
    };
  }
  if (d.status === "suspended")
    return {
      title: "Your store is offline",
      lines: [owed ? <>We could not take <b>{owed}</b>. Pay and your store is back at once. Nothing is deleted.</> : "Pay the open invoice and your store is back at once. Nothing is deleted."],
      action: pay,
    };
  if (d.status === "past_due")
    return {
      title: "Your payment did not go through",
      lines: [
        <>{owed ? <>We could not take <b>{owed}</b>. </> : null}Your store is still online. We will try your card again.</>,
        d.offlineAt && `If it is still unpaid on ${longDate(d.offlineAt)}, your store goes offline until you pay.`,
      ],
      action: pay,
    };
  if (d.endsAt)
    return {
      title: `${name} ends on ${longDate(d.endsAt)}`,
      lines: ["You cancelled your plan. Your store stays online until that day and nothing more is charged."],
      action: d.canManage ? { label: "Keep my plan", run: on.undoCancel, name: "undo" } : undefined,
    };
  const next = d.nextPayment && (
    <>
      Next payment: <b><Money amount={d.nextPayment.total} currency={d.nextPayment.currency} /></b> on {longDate(d.nextPayment.date)}
      {d.nextPayment.tax > 0 && <>, VAT included</>}.
    </>
  );
  if (d.pending)
    return {
      title: name,
      lines: [next, `You change to ${d.pending.plan} on ${longDate(d.pending.date)}.`],
      action: d.canManage ? { label: `Stay on ${name}`, run: on.undoChange, name: "undo" } : undefined,
    };
  if (debt)
    return {
      title: name,
      lines: [next, <>Your change of plan waits for a payment of <b>{owed}</b>.</>],
      action: pay,
    };
  return { title: name, lines: [next, d.interval === "year" ? "You pay once a year." : "You pay every month."] };
}

// The page's one ink card: where the shop stands, and the one thing to do about it.
export default function PlanStatus({
  data,
  busy,
  onPay,
  onUndoCancel,
  onUndoChange,
}: {
  data: BillingOverview;
  busy: string | null;
  onPay: () => void;
  onUndoCancel: () => void;
  onUndoChange: () => void;
}) {
  const w = words(data, { pay: onPay, undoCancel: onUndoCancel, undoChange: onUndoChange });
  return (
    <section aria-label="Your plan" className="rounded-2xl bg-brand-ink p-6 text-white max-md:rounded-[18px] max-md:p-5 dark:border dark:border-white/10">
      <h2 className="text-xl font-bold leading-snug text-balance">{w.title}</h2>
      <div className="mt-2 max-w-[62ch] space-y-1.5 text-[15px] leading-relaxed text-white/80 [&_b]:font-bold [&_b]:text-white">
        {w.lines.filter(Boolean).map((l, i) => (
          <p key={i}>{l}</p>
        ))}
      </div>
      {w.action && (
        <Button
          variant="primary"
          onClick={w.action.run}
          loading={busy === w.action.name}
          className="mt-4 bg-white! px-5 py-2.5 text-brand-ink! hover:bg-white/90! max-md:min-h-[52px] max-md:w-full max-md:text-base"
        >
          {w.action.label}
        </Button>
      )}
      {!data.canManage && data.kind !== "legacy" && (
        <p className="mt-3 text-sm text-white/70">Only the owner of this shop can change the plan.</p>
      )}
    </section>
  );
}
