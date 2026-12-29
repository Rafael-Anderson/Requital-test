"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { dayText, newKey } from "@/lib/buying";
import { HOME, sales, type InvoiceInput, type InvoicePreview, type WaitingCompany, type WaitingOrder } from "@/lib/company-sales";
import { useAct, useLoad } from "@/lib/useBuying";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Select from "@/components/ui/Select";
import { TableSkeleton } from "@/components/ui/Skeleton";
import Textarea from "@/components/ui/Textarea";
import ActionBar from "@/components/phone/ActionBar";
import DepositModal from "@/components/company/DepositModal";
import Frame, { FormError } from "@/components/company/Frame";
import { Chip, HEADING, LINK, ListEmpty, Section, smallText, Totals } from "@/components/company/parts";

export default function NewInvoicePage() {
  return (
    <Frame title="Make an invoice" back={`${HOME}/invoices`}>
      <Suspense>
        <Load />
      </Suspense>
    </Frame>
  );
}

function Load() {
  const params = useSearchParams();
  const { data, error, reload } = useLoad(() => sales.waiting(), "waiting");
  if (!data) return error ? <LoadFailed what="orders to invoice" onRetry={reload} /> : <TableSkeleton rows={4} cols={3} />;
  if (!data.length)
    return (
      <ListEmpty
        title="Nothing to invoice"
        text="Every order of a company is on an invoice already. A new order comes from an accepted quote or a repeating order."
        action={
          <Link href={`${HOME}/quotes/new`}>
            <Button>Write a quote</Button>
          </Link>
        }
      />
    );
  return <Form waiting={data} company={Number(params.get("company")) || null} order={Number(params.get("order")) || null} onChanged={reload} />;
}

// Which orders, and for the ones opened up, how many of each line. NULL: all that is left.
type Choice = Record<number, Record<string, string> | null>;
const lineKey = (itemId: number | null) => String(itemId ?? "delivery");

function Form({ waiting, company, order, onChanged }: { waiting: WaitingCompany[]; company: number | null; order: number | null; onChanged: () => void }) {
  const router = useRouter();
  const { act, busy } = useAct();
  const start = waiting.find((w) => w.company.id === company || w.orders.some((o) => o.id === order)) ?? waiting.find((w) => w.orders.some((o) => !o.waitsFor)) ?? waiting[0];
  const [companyId, setCompanyId] = useState(start.company.id);
  const w = waiting.find((x) => x.company.id === companyId) ?? start;
  const ready = (x: WaitingCompany): Choice => {
    const list = order && x.orders.some((o) => o.id === order) ? x.orders.filter((o) => o.id === order) : x.orders.filter((o) => !o.waitsFor && o.currency === x.orders[0].currency);
    return Object.fromEntries(list.map((o) => [o.id, null]));
  };
  const [choice, setChoice] = useState<Choice>(() => ready(start));
  const [kind, setKind] = useState<"invoice" | "proforma">("invoice");
  const [po, setPo] = useState("");
  const [note, setNote] = useState("");
  const [deposit, setDeposit] = useState<WaitingOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clientKey] = useState(newKey);
  const chosen = w.orders.filter((o) => o.id in choice);

  const input: InvoiceInput = {
    kind,
    companyId,
    orders: chosen.map((o) => {
      const typed = choice[o.id];
      return { orderId: o.id, ...(typed ? { lines: o.lines.map((l) => ({ itemId: l.itemId, quantity: Number(typed[lineKey(l.itemId)] || 0) })).filter((l) => l.quantity > 0) } : {}) };
    }),
    poNumber: po.trim() || null,
    note: note.trim() || null,
    clientKey,
  };
  const wrong = !chosen.length
    ? "Choose at least one order."
    : chosen.flatMap((o) => o.lines.map((l) => ({ l, n: Number(choice[o.id]?.[lineKey(l.itemId)] ?? l.left) }))).find(({ l, n }) => !Number.isInteger(n) || n < 0 || n > l.left)
      ? "Each number must be a whole number, not more than what is left."
      : input.orders.some((o) => o.lines && !o.lines.length)
        ? "One order has nothing chosen. Take it off, or enter how many."
        : null;
  const key = wrong ? null : JSON.stringify({ ...input, note: null, poNumber: null });
  const [preview, setPreview] = useState<{ key: string; data: InvoicePreview | null; error: string | null } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    const t = setTimeout(() => {
      sales
        .previewInvoice(JSON.parse(key) as InvoiceInput)
        .then((data) => live && setPreview({ key, data, error: null }))
        .catch((e: unknown) => live && setPreview({ key, data: null, error: e instanceof Error ? e.message : "Could not work it out" }));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key]);
  const p = preview && preview.key === key ? preview : null;

  async function make() {
    const stop = wrong ?? p?.error;
    if (stop) return setError(stop);
    setError(null);
    const made = await act(() => sales.issue(input), kind === "invoice" ? "Invoice made" : "Pro forma made");
    if (made) router.push(`${HOME}/invoices/${made.id}`);
  }
  const toggle = (o: WaitingOrder, on: boolean) =>
    setChoice((c) => {
      const next = { ...c };
      if (on) next[o.id] = null;
      else delete next[o.id];
      return next;
    });
  const button = (
    <Button type="button" variant="primary" loading={busy} disabled={!!wrong || !p?.data} onClick={() => void make()}>
      {kind === "invoice" ? "Make the invoice" : "Make the pro forma"}
    </Button>
  );
  const summary = p?.data ? <PreviewView p={p.data} kind={kind} /> : <p className={wrong || p?.error ? "text-sm font-medium text-warning-text dark:text-amber-300" : smallText}>{wrong ?? p?.error ?? "Working it out"}</p>;

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_21rem]">
      <div className="min-w-0 space-y-5">
        <Card>
          <div className="grid items-end gap-4 sm:grid-cols-2">
            <Select
              label="Customer"
              value={companyId}
              onChange={(e) => {
                const next = waiting.find((x) => x.company.id === Number(e.target.value))!;
                setCompanyId(next.company.id);
                setChoice(ready(next));
              }}
            >
              {waiting.map((x) => (
                <option key={x.company.id} value={x.company.id}>
                  {x.company.name} ({x.orders.length})
                </option>
              ))}
            </Select>
            <SegmentedToggle
              value={kind}
              onChange={setKind}
              options={[
                { value: "invoice", label: "Invoice" },
                { value: "proforma", label: "Pro forma" },
              ]}
            />
          </div>
          <p className={`mt-3 ${smallText}`}>{kind === "invoice" ? (w.policy === "delivered" ? "This customer is invoiced for what was delivered." : "This customer is invoiced for what was ordered.") : "A pro forma shows what an invoice would say. It is not a tax invoice, and nobody owes money because of it."}</p>
        </Card>
        <Card>
          <h2 className={`mb-1 ${HEADING}`}>Orders</h2>
          <ul>
            {w.orders.map((o) => {
              const on = o.id in choice;
              const typed = choice[o.id];
              const other = !on && chosen.length > 0 && chosen[0].currency !== o.currency;
              return (
                <li key={o.id} className="border-t border-border-light py-3.5 first:border-0 dark:border-white/10">
                  <div className="flex items-center justify-between gap-3">
                    <Checkbox className="min-w-0" label={`Order #${o.number}`} checked={on} disabled={other} onChange={(e) => toggle(o, e.target.checked)} />
                    <span className="shrink-0 whitespace-nowrap text-sm font-bold tabular-nums text-text-primary dark:text-zinc-100">
                      <Money amount={o.left} currency={o.currency} />
                    </span>
                  </div>
                  <div className={`ms-7 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 ${smallText}`}>
                    <span>{[dayText(o.day), o.quoteNumber, o.poNumber].filter(Boolean).join(", ")}</span>
                    {o.waitsFor === "delivery" && <Chip tone="warn">Not delivered yet</Chip>}
                    {o.waitsFor === "month" && <Chip tone="quiet">For the invoice of this month</Chip>}
                    {o.deposit > 0 && (
                      <span>
                        Deposit <Money amount={o.deposit} currency={o.currency} /> is taken off
                      </span>
                    )}
                  </div>
                  <div className="ms-7 mt-1.5 flex flex-wrap gap-x-4">
                    {on && (
                      <button
                        type="button"
                        aria-expanded={!!typed}
                        onClick={() => setChoice((c) => ({ ...c, [o.id]: typed ? null : Object.fromEntries(o.lines.map((l) => [lineKey(l.itemId), String(l.left)])) }))}
                        className={`${LINK} inline-flex cursor-pointer items-center gap-1 whitespace-nowrap text-sm max-md:inline-flex! max-md:min-h-11`}
                      >
                        {typed ? "Invoice all of it" : "Only a part"}
                        <ChevronDown className={`size-4 transition-transform ${typed ? "rotate-180" : ""}`} aria-hidden="true" />
                      </button>
                    )}
                    {!o.deposit && o.left === o.total && (
                      <button type="button" onClick={() => setDeposit(o)} className={`${LINK} cursor-pointer text-sm max-md:min-h-11`}>
                        Ask for a deposit
                      </button>
                    )}
                  </div>
                  {on && typed && (
                    <ul className="ms-7 mt-2 space-y-2.5">
                      {o.lines.map((l) => (
                        <li key={lineKey(l.itemId)} className="flex items-end justify-between gap-3 text-sm">
                          <span className="min-w-0 pb-1.5">
                            <span className="block break-words font-semibold text-text-primary dark:text-zinc-100">{l.name}</span>
                            <span className={smallText}>
                              {[l.detail, l.left < l.quantity ? `${l.left} of ${l.quantity} left` : `${l.quantity} ordered`].filter(Boolean).join(", ")}
                            </span>
                          </span>
                          <span className="w-24 shrink-0">
                            <Input label="Quantity" type="number" min={0} max={l.left} step={1} value={typed[lineKey(l.itemId)] ?? ""} onChange={(e) => setChoice((c) => ({ ...c, [o.id]: { ...typed, [lineKey(l.itemId)]: e.target.value } }))} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
        <Card>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Their order number (PO)" value={po} maxLength={80} placeholder={chosen.find((o) => o.poNumber)?.poNumber ?? "Optional"} onChange={(e) => setPo(e.target.value)} />
            <div className="sm:col-span-2">
              <Textarea label="Note on the invoice (optional)" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
        </Card>
        <div className="lg:hidden">
          <Section title="What it says">{summary}</Section>
        </div>
        <FormError>{error}</FormError>
      </div>
      <aside className="space-y-4 max-lg:hidden lg:sticky lg:top-20">
        <Section title="What it says">{summary}</Section>
        <div className="[&>button]:w-full">{button}</div>
        <p className={smallText}>An invoice gets its number now and is not changed afterwards. A mistake is put right with a credit note.</p>
      </aside>
      <ActionBar desktop="md:flex md:justify-end lg:hidden">{button}</ActionBar>
      {deposit && <DepositModal order={deposit} onClose={() => setDeposit(null)} onMade={(id) => router.push(`${HOME}/invoices/${id}`)} onDone={onChanged} />}
    </div>
  );
}

function PreviewView({ p, kind }: { p: InvoicePreview; kind: string }) {
  return (
    <div className="space-y-3">
      <ul className="space-y-1.5 text-sm">
        {p.lines.map((l, i) => (
          <li key={i} className="flex justify-between gap-3">
            <span className="min-w-0 break-words text-text-secondary dark:text-zinc-300">
              {l.quantity && l.kind !== "deposit" ? `${l.quantity} × ` : ""}
              {l.description}
            </span>
            <span className="shrink-0 whitespace-nowrap tabular-nums">
              <Money amount={l.net} currency={p.currency} />
            </span>
          </li>
        ))}
      </ul>
      <div className="border-t border-border-light pt-3 dark:border-white/10">
        <Totals
          rows={[
            { label: "Before tax", amount: p.net, currency: p.currency },
            { label: "Tax", amount: p.tax, currency: p.currency },
            { label: "Total", amount: p.total, currency: p.currency, strong: true },
          ]}
        />
      </div>
      <p className={smallText}>
        Date {dayText(p.issuedOn)}
        {kind === "invoice" ? `, to be paid by ${dayText(p.dueOn)}` : ""}.
      </p>
    </div>
  );
}
