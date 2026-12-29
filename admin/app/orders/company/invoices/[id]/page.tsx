"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { FileMinus2, Mail, Printer, Wallet } from "lucide-react";
import { dayText, newKey, openPaper } from "@/lib/buying";
import { HOME, INVOICE_LABELS, PAY_METHODS, pdfPath, sales, type Invoice } from "@/lib/company-sales";
import { useAct, useLoad } from "@/lib/useBuying";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import { CardRowMenu } from "@/components/ui/CardList";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import { TableSkeleton } from "@/components/ui/Skeleton";
import ActionBar from "@/components/phone/ActionBar";
import { FormModal } from "@/components/buying/OrderModals";
import CompanyPayModal from "@/components/company/CompanyPayModal";
import Frame from "@/components/company/Frame";
import SendDialog from "@/components/company/SendDialog";
import { Due, Fact, InvoiceChip, LINK, Section, smallText, Totals } from "@/components/company/parts";

type Open = "send" | "pay" | "credit" | null;

export default function InvoicePage() {
  const id = Number(useParams<{ id: string }>().id);
  const router = useRouter();
  const { data: i, error, reload, setData } = useLoad(() => sales.invoice(id), String(id));
  const { act, busy } = useAct();
  const [open, setOpen] = useState<Open>(null);
  if (!i)
    return (
      <Frame title="Invoice" back={`${HOME}/invoices`}>
        {error ? <LoadFailed what="this invoice" onRetry={reload} /> : <TableSkeleton rows={5} cols={4} />}
      </Frame>
    );
  const pdf = () => void act(() => openPaper(pdfPath.invoice(i.id), `${i.number}.pdf`));
  const owed = i.open > 0;
  const buttons: ReactNode = (
    <>
      <Button variant={owed ? "secondary" : "primary"} onClick={() => setOpen("send")}>
        <Mail className="size-4" />
        {i.sentAt ? "Send again" : "Send"}
      </Button>
      {owed && (
        <Button variant="primary" onClick={() => setOpen("pay")}>
          <Wallet className="size-4" />
          They paid
        </Button>
      )}
    </>
  );
  const orders = [...new Map(i.lines.filter((l) => l.orderId).map((l) => [l.orderId!, l.orderNumber])).entries()];
  return (
    <Frame
      title={i.number}
      back={`${HOME}/invoices`}
      under={
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
          <InvoiceChip i={i} />
          <Link href={`${HOME}/companies/${i.company.id}`} className={LINK}>
            {i.company.name}
          </Link>
          <span className="text-text-muted dark:text-zinc-400">{INVOICE_LABELS[i.kind]}</span>
        </div>
      }
      actions={
        <>
          <Button onClick={pdf} disabled={busy}>
            <Printer className="size-4" />
            PDF
          </Button>
          <span className="contents max-md:hidden">{buttons}</span>
          {i.canCredit && <CardRowMenu label="More actions" items={[{ label: "Make a credit note", icon: <FileMinus2 className="size-3.5" />, onClick: () => setOpen("credit") }]} />}
        </>
      }
    >
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0 space-y-5">
          <Card>
            <ul>
              {i.lines.map((l) => (
                <li key={l.id} className="flex items-start justify-between gap-4 border-t border-border-light py-3 text-sm first:border-0 first:pt-0 dark:border-white/10">
                  <span className="min-w-0">
                    <span className="block break-words font-semibold text-text-primary dark:text-zinc-100">{l.description}</span>
                    <span className={smallText}>
                      {l.unitPrice !== null && (
                        <>
                          {l.quantity} × <Money amount={l.unitPrice} currency={i.currency} />
                        </>
                      )}
                      {[l.unitPrice === null ? l.detail : l.detail && `, ${l.detail}`, l.taxRate !== null ? `${l.unitPrice !== null || l.detail ? ", " : ""}${l.taxRate}% tax` : null].filter(Boolean).join("")}
                    </span>
                    {l.creditedTotal > 0 && (
                      <span className="block text-sm text-warning-text dark:text-amber-300">
                        Credited: {l.creditedQuantity ? `${l.creditedQuantity}, ` : ""}
                        <Money amount={l.creditedTotal} currency={i.currency} />
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums">
                    <Money amount={l.net} currency={i.currency} />
                  </span>
                </li>
              ))}
            </ul>
            <div className="ms-auto mt-3 max-w-xs">
              <Totals
                rows={[
                  { label: "Before tax", amount: i.net, currency: i.currency },
                  { label: "Tax", amount: i.tax, currency: i.currency },
                  { label: "Total", amount: i.total, currency: i.currency, strong: true },
                  ...(i.credited > 0 ? [{ label: "Credit notes", amount: -i.credited, currency: i.currency }] : []),
                  ...(i.paid > 0 ? [{ label: "Paid", amount: -i.paid, currency: i.currency }] : []),
                  ...(i.kind === "invoice" || i.kind === "deposit" ? [{ label: "Left to pay", amount: i.open, currency: i.currency, strong: true }] : []),
                ]}
              />
            </div>
          </Card>
          {i.note && (
            <Section title={i.kind === "credit" ? "Why" : "Note"}>
              <p className="whitespace-pre-line break-words text-sm">{i.note}</p>
            </Section>
          )}
          {i.payments.length > 0 && (
            <Section title="Payments">
              <Small rows={i.payments.map((p) => ({ key: p.id, a: p.number, b: `${dayText(p.paidOn)}, ${PAY_METHODS[p.method] ?? p.method}`, c: <Money amount={p.amount} currency={i.currency} /> }))} />
            </Section>
          )}
          {i.credits.length > 0 && (
            <Section title="Credit notes">
              <Small rows={i.credits.map((c) => ({ key: c.id, href: `${HOME}/invoices/${c.id}`, a: c.number, b: [dayText(c.issuedOn), c.note].filter(Boolean).join(", "), c: <Money amount={c.total} currency={i.currency} /> }))} />
            </Section>
          )}
        </div>
        <Section title="About it">
          <dl className="space-y-3">
            <Fact label="Date">{dayText(i.issuedOn)}</Fact>
            {i.dueOn && (
              <Fact label="To be paid by">
                <Due i={i} />
              </Fact>
            )}
            <Fact label="Sent">{i.sentAt ? `${dayText(i.sentAt)}, to ${i.sentTo}` : "Not yet"}</Fact>
            {orders.length > 0 && (
              <Fact label={orders.length > 1 ? "Orders" : "Order"}>
                <span className="flex flex-wrap gap-x-3">
                  {orders.map(([oid, n]) => (
                    <Link key={oid} href={`/orders/${oid}`} className={LINK}>
                      #{n}
                    </Link>
                  ))}
                </span>
              </Fact>
            )}
            {i.poNumber && <Fact label="Their order number">{i.poNumber}</Fact>}
            {i.creditOf && (
              <Fact label="For invoice">
                <Link href={`${HOME}/invoices/${i.creditOf.id}`} className={LINK}>
                  {i.creditOf.number}
                </Link>
              </Fact>
            )}
            <Fact label="Made out to">
              {i.parties.company.legalName ?? i.parties.company.name}
              {i.parties.company.address && <span className="block">{i.parties.company.address}</span>}
              {i.parties.company.trn && <span className="block">Tax number {i.parties.company.trn}</span>}
            </Fact>
            {i.reminders.length > 0 && <Fact label="Reminders">{i.reminders.map((r) => dayText(r.createdAt)).join(", ")}</Fact>}
          </dl>
        </Section>
      </div>
      <ActionBar desktop="md:hidden">
        <div className="flex w-full gap-2.5 [&>button]:flex-1">{buttons}</div>
      </ActionBar>
      {open === "send" && (
        <SendDialog
          title={`Send ${i.number}`}
          email={i.emails[0] ?? i.company.email}
          emails={i.emails}
          about={owed ? "They get the PDF and a link where they can see it and pay." : "They get the PDF and a link where they can see it."}
          onEmail={async (d) => setData(await sales.sendInvoice(i.id, d))}
          onClose={() => setOpen(null)}
          onDone={() => {}}
        />
      )}
      {open === "pay" && <CompanyPayModal company={i.company} currency={i.currency} invoiceId={i.id} onClose={() => setOpen(null)} onDone={reload} />}
      {open === "credit" && <CreditModal invoice={i} onClose={() => setOpen(null)} onMade={(cid) => router.push(`${HOME}/invoices/${cid}`)} />}
    </Frame>
  );
}

function Small({ rows }: { rows: { key: number; href?: string; a: string; b: string; c: ReactNode }[] }) {
  return (
    <ul className="divide-y divide-border-light dark:divide-white/10">
      {rows.map((r) => (
        <li key={r.key} className="flex items-start justify-between gap-3 py-2.5 text-sm">
          <span className="min-w-0">
            {r.href ? (
              <Link href={r.href} className={LINK}>
                {r.a}
              </Link>
            ) : (
              <span className="font-semibold text-text-primary dark:text-zinc-100">{r.a}</span>
            )}
            <span className={`block break-words ${smallText}`}>{r.b}</span>
          </span>
          <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums">{r.c}</span>
        </li>
      ))}
    </ul>
  );
}

// An invoice is never changed. This takes back all of it, some pieces, or part of a price.
function CreditModal({ invoice, onClose, onMade }: { invoice: Invoice; onClose: () => void; onMade: (id: number) => void }) {
  const left = invoice.lines.map((l) => ({ ...l, pieces: l.quantity - l.creditedQuantity, amount: l.total - l.creditedTotal })).filter((l) => l.amount > 0);
  const [how, setHow] = useState<"all" | "pieces" | "price">("all");
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [again, setAgain] = useState(false);
  const [reason, setReason] = useState("");
  const [clientKey] = useState(newKey);
  const pieces = left.filter((l) => l.unitPrice !== null && l.pieces > 0);
  const shown = how === "pieces" ? pieces : left;
  return (
    <FormModal
      title={`Credit note for ${invoice.number}`}
      save="Make the credit note"
      done="Credit note made"
      onClose={onClose}
      onDone={() => {}}
      submit={async () => {
        const lines = how === "all" ? undefined : shown.map((l) => ({ l, n: Number(typed[l.id] || 0) })).filter((x) => x.n);
        if (lines && !lines.length) return how === "pieces" ? "Enter how many of an item." : "Enter how much less.";
        const bad = lines?.find(({ l, n }) => !(n > 0) || (how === "pieces" ? !Number.isInteger(n) || n > l.pieces : n > l.amount));
        if (bad) return `${bad.l.description}: enter a number that is not more than what is left.`;
        if (!reason.trim()) return "Say why. It is printed on the credit note.";
        const made = await sales.credit(invoice.id, {
          ...(lines ? { lines: lines.map(({ l, n }) => ({ lineId: l.id, ...(how === "pieces" ? { quantity: n } : { amount: n }) })) } : {}),
          reason: reason.trim(),
          billAgain: how !== "price" && again,
          clientKey,
        });
        onMade(made.id);
      }}
    >
      <p className={smallText}>An invoice is never changed. A credit note takes back all or a part of it, with its tax.</p>
      <SegmentedToggle
        value={how}
        onChange={(h) => {
          setHow(h);
          setTyped({});
        }}
        options={[
          { value: "all", label: "All of it" },
          ...(pieces.length ? [{ value: "pieces" as const, label: "Some pieces" }] : []),
          { value: "price", label: "Lower price" },
        ]}
      />
      {how !== "all" &&
        shown.map((l) => (
          <Input
            key={l.id}
            label={how === "pieces" ? `${l.description} (${l.pieces} on the invoice)` : `${l.description}: less by, with tax (${invoice.currency})`}
            type="number"
            min={0}
            max={how === "pieces" ? l.pieces : l.amount}
            step={how === "pieces" ? 1 : "any"}
            value={typed[l.id] ?? ""}
            onChange={(e) => setTyped((x) => ({ ...x, [l.id]: e.target.value }))}
          />
        ))}
      {how !== "price" && (
        <div>
          <p className="mb-1.5 text-[13px] font-medium text-text-secondary dark:text-zinc-400">What happens to the order</p>
          <SegmentedToggle
            value={again ? "again" : "gone"}
            onChange={(v) => setAgain(v === "again")}
            options={[
              { value: "gone", label: "They do not pay for it" },
              { value: "again", label: "I will invoice it again" },
            ]}
          />
        </div>
      )}
      <Input label="Why" value={reason} maxLength={1000} placeholder="It is printed on the credit note" onChange={(e) => setReason(e.target.value)} />
    </FormModal>
  );
}
