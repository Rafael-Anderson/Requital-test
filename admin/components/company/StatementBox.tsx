"use client";

import { useState } from "react";
import { Mail, Printer } from "lucide-react";
import Link from "next/link";
import { dayText, localDay, openPaper, plusDays } from "@/lib/buying";
import { HOME, pdfPath, sales, type Company } from "@/lib/company-sales";
import { useAct, useLoad } from "@/lib/useBuying";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import SendDialog from "@/components/company/SendDialog";
import { AgeBar, Section, smallText } from "@/components/company/parts";

const WORDS: Record<string, string> = { invoice: "Invoice", deposit: "Deposit invoice", credit: "Credit note", payment: "Payment", back: "Money given back" };

// What was invoiced, paid and is left, between two days. The same figures as the PDF.
export default function StatementBox({ company }: { company: Company }) {
  const [from, setFrom] = useState(plusDays(localDay(), -90));
  const [to, setTo] = useState(localDay());
  const [sending, setSending] = useState(false);
  const { act, busy } = useAct();
  const period = { from, to };
  const { data: s, error } = useLoad(() => sales.statement(company.id, period), `${company.id}|${from}|${to}`);
  const emails = company.people.filter((p) => p.email).sort((a, b) => Number(b.getsInvoices) - Number(a.getsInvoices));
  return (
    <Section
      title="Statement"
      action={
        <div className="flex gap-2">
          <Button size="sm" disabled={busy || !s} onClick={() => void act(() => openPaper(pdfPath.statement(company.id, period), `statement-${to}.pdf`))}>
            <Printer className="size-3.5" />
            PDF
          </Button>
          <Button size="sm" disabled={!s} onClick={() => setSending(true)}>
            <Mail className="size-3.5" />
            Send
          </Button>
        </div>
      }
    >
      <div className="mb-4 grid max-w-md grid-cols-2 gap-3">
        <Input label="From" type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        <Input label="To" type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
      </div>
      {error && <p className="text-sm text-danger-text dark:text-red-300">{error}</p>}
      {s && (
        <>
          <ul className="text-sm">
            <Row what="Before" amount={s.before} balance={s.before} currency={s.currency} />
            {s.lines.map((l) => (
              <Row
                key={`${l.kind}${l.id}`}
                what={
                  l.kind === "payment" || l.kind === "back" ? (
                    `${WORDS[l.kind]} ${l.number}`
                  ) : (
                    <Link href={`${HOME}/invoices/${l.id}`} className="hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center">
                      {WORDS[l.kind] ?? l.kind} {l.number}
                    </Link>
                  )
                }
                under={[dayText(l.day), l.extra].filter(Boolean).join(", ")}
                amount={l.amount}
                balance={l.balance}
                currency={s.currency}
              />
            ))}
            <li className="flex justify-between gap-4 border-t border-border pt-3 text-base font-bold text-text-primary dark:border-white/10 dark:text-zinc-50">
              <span>{s.after < 0 ? "You owe them" : "They owe you"}</span>
              <span className="tabular-nums">
                <Money amount={Math.abs(s.after)} currency={s.currency} />
              </span>
            </li>
          </ul>
          <div className="mt-4">
            <AgeBar ages={s.ages} currency={s.currency} />
          </div>
        </>
      )}
      {sending && (
        <SendDialog
          title="Send the statement"
          email={emails[0]?.email ?? company.email}
          emails={emails.map((p) => p.email!)}
          about={`They get the statement from ${dayText(from)} to ${dayText(to)} as a PDF.`}
          onEmail={(d) => sales.sendStatement(company.id, { ...period, ...d })}
          onClose={() => setSending(false)}
          onDone={() => {}}
        />
      )}
    </Section>
  );
}

function Row({ what, under, amount, balance, currency }: { what: React.ReactNode; under?: string; amount: number; balance: number; currency: string }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 border-t border-border-light py-2.5 first:border-0 sm:grid-cols-[minmax(0,1fr)_8rem_8rem] dark:border-white/10">
      <span className="min-w-0">
        <span className="block break-words font-semibold text-text-primary dark:text-zinc-100">{what}</span>
        {under && <span className={smallText}>{under}</span>}
      </span>
      <span className="text-end tabular-nums text-text-secondary dark:text-zinc-300">{under && <Money amount={amount} currency={currency} />}</span>
      <span className="text-end tabular-nums max-sm:col-start-2 max-sm:text-text-muted sm:font-semibold">
        <span className="sm:hidden">Then </span>
        <Money amount={balance} currency={currency} />
      </span>
    </li>
  );
}
