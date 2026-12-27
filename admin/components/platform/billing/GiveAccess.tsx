"use client";

import { useEffect, useState } from "react";
import { failure } from "@/components/platform/billing/parts";
import Button from "@/components/ui/Button";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import Select from "@/components/ui/Select";
import Textarea from "@/components/ui/Textarea";
import { useToast } from "@/components/ui/Toast";
import { platformBilling, PlatformApiError, type PlatformPlan } from "@/lib/platform-api";

type What = "trial" | "free" | "legacy";
const WORDS: Record<What, { button: string; title: string; text: string; submit: string; done: string }> = {
  trial: {
    button: "Give trial days",
    title: "Give trial days",
    text: "Added to a trial that is still running, or counted from today. A shop that is offline is back at once.",
    submit: "Give trial",
    done: "Trial given",
  },
  free: {
    button: "Give a free plan",
    title: "Give a free plan",
    text: "The shop pays nothing. With an end date, the owner is told before it ends.",
    submit: "Give free plan",
    done: "Free plan given",
  },
  legacy: {
    button: "Free for good",
    title: "Free for good",
    text: "The shop gets the free legacy plan back: everything included, never billed.",
    submit: "Make it free",
    done: "The shop is free for good",
  },
};

export default function GiveAccess({
  shopId,
  legacy,
  testShop,
  paying,
  onDone,
}: {
  shopId: number;
  legacy: boolean;
  testShop: boolean;
  paying: boolean;
  onDone: () => void;
}) {
  const [open, setOpen] = useState<What | null>(null);
  if (legacy && !testShop)
    return <p className="mt-4 text-sm text-slate-400">Free for good. Only the owner can choose to move this shop to a paid plan.</p>;
  if (paying) return <p className="mt-4 text-sm text-slate-400">This shop pays by card. To give it a free plan, cancel its subscription in Stripe first.</p>;
  return (
    <div className="mt-4 flex flex-wrap gap-2">
      {(["trial", "free", ...(legacy ? [] : (["legacy"] as const))] as const).map((w) => (
        <button
          key={w}
          type="button"
          onClick={() => setOpen(w)}
          className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm font-semibold text-slate-200 hover:bg-slate-800 max-md:min-h-11"
        >
          {WORDS[w].button}
        </button>
      ))}
      {open && <GiveModal what={open} shopId={shopId} onClose={() => setOpen(null)} onDone={() => { setOpen(null); onDone(); }} />}
    </div>
  );
}

function GiveModal({ what, shopId, onClose, onDone }: { what: What; shopId: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const w = WORDS[what];
  const [form, setForm] = useState({ days: "14", planId: "", endsAt: "", shopName: "", note: "" });
  const [plans, setPlans] = useState<PlatformPlan[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const field = (k: keyof typeof form) => ({ value: form[k], onChange: (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value }), error: errors[k] });

  useEffect(() => {
    if (what !== "free") return;
    let live = true;
    platformBilling
      .plans()
      .then((d) => live && setPlans(d.plans.filter((p) => !p.legacy)))
      .catch(() => live && setError("Could not load the plans. Close this and try again."));
    return () => {
      live = false;
    };
  }, [what]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setErrors({});
    const note = form.note.trim();
    try {
      if (what === "trial") await platformBilling.giveTrial(shopId, { days: Number(form.days), note });
      else if (what === "legacy") await platformBilling.restoreLegacy(shopId, { shopName: form.shopName, note });
      // The whole last day is included.
      else await platformBilling.giveFreePlan(shopId, { planId: Number(form.planId), endsAt: form.endsAt ? new Date(`${form.endsAt}T23:59:59`).toISOString() : undefined, note });
      toast(w.done);
      onDone();
    } catch (err) {
      if (err instanceof PlatformApiError && err.fieldErrors) setErrors(err.fieldErrors);
      else setError(failure(err));
      setBusy(false);
    }
  }

  return (
    <Modal
      size="sm"
      trapFocus
      title={w.title}
      onClose={onClose}
      footer={(close) => (
        <>
          <Button onClick={close} className="py-2.5 max-md:min-h-[52px] max-md:flex-1">Not now</Button>
          <Button type="submit" form="give-access" variant="primary" loading={busy} className="py-2.5 max-md:min-h-[52px] max-md:flex-1">{w.submit}</Button>
        </>
      )}
    >
      <form id="give-access" onSubmit={save} className="space-y-4">
        <p className="text-sm text-text-secondary dark:text-zinc-400">{w.text}</p>
        {what === "trial" && <Input label="Days" type="number" required min={1} max={365} {...field("days")} />}
        {what === "free" && (
          <>
            <Select label="Plan" required {...field("planId")}>
              <option value="">Choose a plan</option>
              {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
            <Input label="Free until (empty: no end)" type="date" {...field("endsAt")} />
          </>
        )}
        {what === "legacy" && <Input label="Type the shop name to confirm" required maxLength={191} {...field("shopName")} />}
        <Textarea label="Why? Kept with the shop and in the audit log." required minLength={3} maxLength={500} rows={2} {...field("note")} />
        {error && <InlineErrorMessage>{error}</InlineErrorMessage>}
      </form>
    </Modal>
  );
}
