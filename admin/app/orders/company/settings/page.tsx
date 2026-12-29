"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { plural } from "@/lib/buying";
import { sales, type CompanySettings, type ReminderStep } from "@/lib/company-sales";
import { confirmDialog } from "@/lib/dialogs";
import { useAct, useLoad } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import { TableSkeleton } from "@/components/ui/Skeleton";
import Textarea from "@/components/ui/Textarea";
import Toggle from "@/components/ui/Toggle";
import { FormModal } from "@/components/buying/OrderModals";
import Frame, { FormError } from "@/components/company/Frame";
import { HEADING, smallText } from "@/components/company/parts";
import PriceListsCard from "@/components/pos/PriceListsCard";

export default function CompanySettingsPage() {
  const { data, error, reload } = useLoad(sales.settings, "settings");
  return (
    <Frame title="Settings">
      {!data ? (
        error ? <LoadFailed what="the settings" onRetry={reload} /> : <TableSkeleton rows={6} cols={2} />
      ) : (
        <div className="max-w-3xl space-y-5">
          <SettingsForm start={data} />
          <Reminders />
          <PriceListsCard company />
          <Templates />
        </div>
      )}
    </Frame>
  );
}

function SettingsForm({ start }: { start: CompanySettings }) {
  const { act, busy } = useAct();
  const [s, setS] = useState(start);
  const [days, setDays] = useState({ quote: String(start.quoteDays), pay: String(start.paymentDays), remind: String(start.quoteReminderDays ?? 3) });
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<CompanySettings>) => setS((now) => ({ ...now, ...change }));
  const whole = (text: string, from: number, to: number) => text.trim() !== "" && Number.isInteger(Number(text)) && Number(text) >= from && Number(text) <= to;

  async function save() {
    const wrong = !whole(days.quote, 1, 365)
      ? "How long a quote is open: enter 1 to 365 days."
      : !whole(days.pay, 0, 365)
        ? "Days to pay: enter 0 to 365."
        : s.quoteReminderDays !== null && !whole(days.remind, 1, 60)
          ? "Remind before the last day: enter 1 to 60 days."
          : null;
    setError(wrong);
    if (wrong) return;
    await act(
      () => sales.saveSettings({ ...s, quoteDays: Number(days.quote), paymentDays: Number(days.pay), quoteReminderDays: s.quoteReminderDays === null ? null : Number(days.remind), quoteTerms: s.quoteTerms?.trim() || null, bankDetails: s.bankDetails?.trim() || null }),
      "Settings saved",
    );
  }
  return (
    <Card>
      <form
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="space-y-4">
          <h2 className={HEADING}>Quotes</h2>
          <div className="max-w-xs">
            <Input label="A new quote is open for (days)" type="number" min={1} max={365} step={1} value={days.quote} onChange={(e) => setDays({ ...days, quote: e.target.value })} />
          </div>
          <Textarea label="Your terms, on every new quote" rows={4} maxLength={5000} value={s.quoteTerms ?? ""} placeholder="What a customer agrees to when they accept" onChange={(e) => set({ quoteTerms: e.target.value })} />
          <Switch label="Remind customers who did not answer" text="One email before the last day of a quote." on={s.quoteReminderDays !== null} onChange={(on) => set({ quoteReminderDays: on ? Number(days.remind) || 3 : null })} />
          {s.quoteReminderDays !== null && (
            <div className="max-w-xs">
              <Input label="Days before the last day" type="number" min={1} max={60} step={1} value={days.remind} onChange={(e) => setDays({ ...days, remind: e.target.value })} />
            </div>
          )}
          <Switch label="Branch staff see what is left after cost" text="Off: only the owner and managers see the margin of a quote." on={s.branchSeesMargin} onChange={(branchSeesMargin) => set({ branchSeesMargin })} />
        </div>
        <div className="space-y-4 border-t border-border-light pt-5 dark:border-white/10">
          <h2 className={HEADING}>Invoices</h2>
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-text-secondary dark:text-zinc-400">Invoice companies for</p>
            <SegmentedToggle
              value={s.invoicePolicy}
              onChange={(invoicePolicy) => set({ invoicePolicy })}
              options={[
                { value: "ordered", label: "What was ordered" },
                { value: "delivered", label: "What was delivered" },
              ]}
            />
            <p className={`mt-1.5 ${smallText}`}>A company can have its own choice, on its page.</p>
          </div>
          <div className="max-w-xs">
            <Input label="Days to pay an invoice" type="number" min={0} max={365} step={1} value={days.pay} onChange={(e) => setDays({ ...days, pay: e.target.value })} />
          </div>
          <Textarea label="Bank details, on every invoice and statement" rows={3} maxLength={1000} value={s.bankDetails ?? ""} placeholder={"Name of the bank\nIBAN"} onChange={(e) => set({ bankDetails: e.target.value })} />
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-text-secondary dark:text-zinc-400">When a company goes over its credit limit</p>
            <SegmentedToggle
              value={s.creditLimitAction}
              onChange={(creditLimitAction) => set({ creditLimitAction })}
              options={[
                { value: "warn", label: "Warn me" },
                { value: "block", label: "Stop the order" },
              ]}
            />
            <p className={`mt-1.5 ${smallText}`}>Only for a company that has a limit. You set it on the page of the company.</p>
          </div>
        </div>
        <FormError>{error}</FormError>
        <Button type="submit" variant="primary" loading={busy} className="max-md:min-h-12 max-md:w-full">
          Save settings
        </Button>
      </form>
    </Card>
  );
}

function Switch({ label, text, on, onChange }: { label: string; text: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-text-primary dark:text-zinc-100">{label}</p>
        <p className={smallText}>{text}</p>
      </div>
      <Toggle checked={on} onChange={onChange} label={label} />
    </div>
  );
}

const whenText = (days: number) => (days < 0 ? `${plural(-days, "day")} before it is due` : days === 0 ? "On the day it is due" : `${plural(days, "day")} late`);

// Emails about an open invoice, in steps. A step sends nothing until the owner turns it on.
function Reminders() {
  const { data, error, reload, setData } = useLoad(sales.steps, "steps");
  const { act, busy } = useAct();
  const [open, setOpen] = useState<ReminderStep | "new" | null>(null);
  return (
    <Card>
      <h2 className={HEADING}>Payment reminders</h2>
      <p className={`mb-3 mt-1 ${smallText}`}>Emails about an invoice that is not paid. A step sends nothing until you turn it on, and then only for invoices whose day is still to come.</p>
      {!data ? (
        error ? <LoadFailed what="reminders" onRetry={reload} /> : <TableSkeleton rows={2} cols={2} />
      ) : (
        <ul className="divide-y divide-border-light dark:divide-white/10">
          {data.map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-text-primary dark:text-zinc-100">{whenText(r.days)}</p>
                <p className={`truncate ${smallText}`}>{r.subject}</p>
              </div>
              <button type="button" aria-label={`Change the reminder ${whenText(r.days)}`} onClick={() => setOpen(r)} className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-page max-md:size-11 dark:hover:bg-white/10">
                <Pencil className="size-4" />
              </button>
              <Toggle checked={r.isOn} disabled={busy} label={`Send the reminder ${whenText(r.days)}`} onChange={(isOn) => void act(() => sales.saveStep({ days: r.days, subject: r.subject, body: r.body, isOn }, r.id), isOn ? "Turned on" : "Turned off").then((d) => d && setData(d))} />
            </li>
          ))}
        </ul>
      )}
      <Button type="button" className="mt-2" onClick={() => setOpen("new")}>
        <Plus className="size-4" />
        Add a step
      </Button>
      {open && <StepModal step={open === "new" ? null : open} onClose={() => setOpen(null)} onDone={setData} />}
    </Card>
  );
}

const WORDS = ["number", "company", "amount", "date", "shop"];
function StepModal({ step, onClose, onDone }: { step: ReminderStep | null; onClose: () => void; onDone: (d: ReminderStep[]) => void }) {
  const [side, setSide] = useState<"before" | "after">(step && step.days < 0 ? "before" : "after");
  const [days, setDays] = useState(String(Math.abs(step?.days ?? 7)));
  const [subject, setSubject] = useState(step?.subject ?? "Invoice {number} is not paid yet");
  const [body, setBody] = useState(step?.body ?? "Hello {company},\n\nInvoice {number} of {amount} was due on {date}. If you paid it already, thank you, and you can leave this email.\n\n{shop}");
  return (
    <FormModal
      title={step ? "Change this reminder" : "Add a reminder"}
      save="Save"
      done="Saved"
      onClose={onClose}
      onDone={() => {}}
      submit={async () => {
        const n = Number(days);
        if (days.trim() === "" || !Number.isInteger(n) || n < 0 || n > (side === "before" ? 60 : 365)) return `Enter the days as a whole number, at most ${side === "before" ? 60 : 365}.`;
        if (!subject.trim() || !body.trim()) return "Write a subject and a text.";
        const unknown = [...`${subject} ${body}`.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]).find((w) => !WORDS.includes(w));
        if (unknown !== undefined) return `{${unknown}} is not one of the words that are filled in.`;
        onDone(await sales.saveStep({ days: side === "before" ? -n : n, subject: subject.trim(), body: body.trim(), isOn: step?.isOn ?? false }, step?.id));
      }}
    >
      <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-end gap-3">
        <Input label="Days" type="number" min={0} step={1} value={days} onChange={(e) => setDays(e.target.value)} />
        <SegmentedToggle
          value={side}
          onChange={setSide}
          options={[
            { value: "before", label: "Before it is due" },
            { value: "after", label: "After it was due" },
          ]}
        />
      </div>
      <Input label="Subject" value={subject} maxLength={190} onChange={(e) => setSubject(e.target.value)} />
      <Textarea label="Text" rows={7} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} />
      <p className={smallText}>Filled in for you: {WORDS.map((w) => `{${w}}`).join(", ")}. The PDF and the link to the invoice go with it.</p>
      {step && (
        <Button
          type="button"
          variant="danger"
          onClick={() =>
            void confirmDialog({ message: "Remove this reminder?", confirmLabel: "Remove", cancelLabel: "Keep", destructive: true }).then(async (yes) => {
              if (!yes) return;
              onDone(await sales.removeStep(step.id));
              onClose();
            })
          }
        >
          Remove
        </Button>
      )}
    </FormModal>
  );
}

function Templates() {
  const { data, setData } = useLoad(sales.templates, "templates");
  const { act, busy } = useAct();
  return (
    <Card>
      <h2 className={HEADING}>Your quote templates</h2>
      <p className={`mt-1 ${smallText}`}>Open a quote you like and choose Save as a template.</p>
      {!!data?.saved.length && (
        <ul className="mt-2 divide-y divide-border-light dark:divide-white/10">
          {data.saved.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0 text-sm">
                <span className="block truncate font-semibold text-text-primary dark:text-zinc-100">{t.name}</span>
                <span className={smallText}>{plural(t.lines, "line")}</span>
              </span>
              <button
                type="button"
                disabled={busy}
                aria-label={`Remove ${t.name}`}
                onClick={() =>
                  void confirmDialog({ message: `Remove the template "${t.name}"? Quotes made from it stay.`, confirmLabel: "Remove", cancelLabel: "Keep", destructive: true }).then(async (yes) => {
                    const next = yes && (await act(() => sales.removeTemplate(t.id), "Removed"));
                    if (next) setData(next);
                  })
                }
                className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-danger-bg hover:text-danger-text max-md:size-11 dark:hover:bg-red-950"
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
