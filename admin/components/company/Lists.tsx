"use client";

import { useState } from "react";
import { Undo2 } from "lucide-react";
import { dayText, sumMoney } from "@/lib/buying";
import { HOME, INVOICE_LABELS, PAY_METHODS, sales, type InvoiceRow, type PaymentRow } from "@/lib/company-sales";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import { CardList, CardListItem, CardRowMenu } from "@/components/ui/CardList";
import Input from "@/components/ui/Input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/Table";
import { FormModal } from "@/components/buying/OrderModals";
import { Chip, Due, InvoiceChip, RowLink, smallText } from "@/components/company/parts";

const strong = "font-bold tabular-nums text-text-primary dark:text-zinc-100";

export function InvoiceTable({ rows, company = true }: { rows: InvoiceRow[]; company?: boolean }) {
  return (
    <>
      <CardList>
        {rows.map((i) => (
          <CardListItem key={i.id} href={`${HOME}/invoices/${i.id}`} openLabel={`Open ${i.number}`} actions={<InvoiceChip i={i} />}>
            <div className="truncate text-[15px] font-semibold text-text-primary dark:text-zinc-100">{company ? i.company.name : i.number}</div>
            <div className={`truncate ${smallText}`}>
              {company ? `${i.number}, ` : ""}
              {i.kind === "invoice" ? dayText(i.issuedOn) : INVOICE_LABELS[i.kind]}
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-3 text-sm">
              <span className={strong}>
                <Money amount={i.total} currency={i.currency} />
              </span>
              {i.open > 0 && i.open < i.total && (
                <span className={smallText}>
                  <Money amount={i.open} currency={i.currency} /> left
                </span>
              )}
              {i.open > 0 && <Due i={i} />}
            </div>
          </CardListItem>
        ))}
      </CardList>
      <Table className={`hidden md:block [&_td.text-end]:whitespace-nowrap ${company ? "" : "max-xl:[&_td]:px-2 max-xl:[&_th]:px-2"}`}>
        <THead>
          <TR>
            <TH className="text-start">Number</TH>
            {company && <TH className="text-start">Customer</TH>}
            <TH className={`text-start ${company ? "" : "max-xl:hidden"}`}>Date</TH>
            <TH className="text-start">Pay by</TH>
            <TH className="text-end">Total</TH>
            <TH className="text-end">Left to pay</TH>
            <TH className="text-start">Status</TH>
          </TR>
        </THead>
        <TBody>
          {rows.map((i) => (
            <TR key={i.id}>
              <TD>
                <RowLink href={`${HOME}/invoices/${i.id}`}>{i.number}</RowLink>
                {i.kind !== "invoice" && <div className="text-xs text-text-muted dark:text-zinc-400">{INVOICE_LABELS[i.kind]}</div>}
              </TD>
              {company && <TD>{i.company.name}</TD>}
              <TD className={`whitespace-nowrap ${company ? "" : "max-xl:hidden"}`}>{dayText(i.issuedOn)}</TD>
              <TD className="whitespace-nowrap">
                <Due i={i} />
              </TD>
              <TD className="text-end tabular-nums">
                <Money amount={i.total} currency={i.currency} />
              </TD>
              <TD className="text-end">{i.open > 0 && <span className={strong}><Money amount={i.open} currency={i.currency} /></span>}</TD>
              <TD>
                <InvoiceChip i={i} />
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </>
  );
}

const amountOf = (p: PaymentRow) => (p.direction === "out" ? -p.amount : p.amount);
export function PaymentTable({ rows, company = true, onChanged }: { rows: PaymentRow[]; company?: boolean; onChanged: () => void }) {
  const [back, setBack] = useState<PaymentRow | null>(null);
  // A card payment on the website is given back in its order, not crossed out here.
  const canTake = (p: PaymentRow) => !p.voided && p.method !== "online";
  const how = (p: PaymentRow) => `${p.direction === "out" ? "Given back, " : ""}${PAY_METHODS[p.method] ?? p.method}`;
  const chip = (p: PaymentRow) =>
    p.voided ? (
      <Chip tone="quiet">Taken back</Chip>
    ) : p.direction === "in" && p.used < p.amount ? (
      <Chip tone="warn">
        <Money amount={sumMoney([p.amount, -p.used], p.currency)} currency={p.currency} /> not used
      </Chip>
    ) : null;
  return (
    <>
      <CardList>
        {rows.map((p) => (
          <CardListItem key={p.id} openLabel={p.number} actions={canTake(p) ? <CardRowMenu label={`Actions for ${p.number}`} items={[{ label: "Take back", icon: <Undo2 className="size-3.5" />, onClick: () => setBack(p), danger: true }]} /> : undefined}>
            <div className="truncate text-[15px] font-semibold text-text-primary dark:text-zinc-100">{company ? p.company.name : p.number}</div>
            <div className={smallText}>
              {dayText(p.paidOn)}, {how(p)}
              {p.reference ? `, ${p.reference}` : ""}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className={`${strong} ${p.voided ? "line-through opacity-60" : ""}`}>
                <Money amount={amountOf(p)} currency={p.currency} />
              </span>
              {p.papers && <span className={smallText}>{p.papers}</span>}
              {chip(p)}
            </div>
          </CardListItem>
        ))}
      </CardList>
      <Table className={`hidden md:block [&_td.text-end]:whitespace-nowrap ${company ? "" : "max-xl:[&_td]:px-2 max-xl:[&_th]:px-2"}`}>
        <THead>
          <TR>
            <TH className="text-start">Day</TH>
            <TH className="text-start">Number</TH>
            {company && <TH className="text-start">Customer</TH>}
            <TH className="text-start">How</TH>
            <TH className="text-start">For</TH>
            <TH className="text-end">Amount</TH>
            <TH className="text-end">
              <span className="sr-only">Actions</span>
            </TH>
          </TR>
        </THead>
        <TBody>
          {rows.map((p) => (
            <TR key={p.id}>
              <TD className="whitespace-nowrap">{dayText(p.paidOn)}</TD>
              <TD className="font-semibold">{p.number}</TD>
              {company && (
                <TD>
                  <RowLink href={`${HOME}/companies/${p.company.id}`}>{p.company.name}</RowLink>
                </TD>
              )}
              <TD>
                {how(p)}
                {p.reference && <div className="text-xs text-text-muted dark:text-zinc-400">{p.reference}</div>}
              </TD>
              <TD>
                <span className="flex flex-wrap items-center gap-2">
                  {p.papers}
                  {chip(p)}
                </span>
                {p.voidReason && <div className="text-xs text-text-muted dark:text-zinc-400">{p.voidReason}</div>}
              </TD>
              <TD className={`text-end ${strong} ${p.voided ? "line-through opacity-60" : ""}`}>
                <Money amount={amountOf(p)} currency={p.currency} />
              </TD>
              <TD className="text-end">
                {canTake(p) && (
                  <Button size="sm" onClick={() => setBack(p)}>
                    <Undo2 className="size-3.5" />
                    Take back
                  </Button>
                )}
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
      {back && <TakeBack payment={back} onClose={() => setBack(null)} onDone={onChanged} />}
    </>
  );
}

function TakeBack({ payment, onClose, onDone }: { payment: PaymentRow; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  return (
    <FormModal
      title={`Take back ${payment.number}`}
      save="Take back"
      done="Taken back"
      danger
      onClose={onClose}
      onDone={onDone}
      submit={async () => {
        if (!reason.trim()) return "Say why, so others understand it later.";
        await sales.takeBack(payment.id, reason.trim());
      }}
    >
      <p className={smallText}>For a payment typed wrong, or a cheque that did not clear. It stays in the list, crossed out, and its invoices are open again.</p>
      <Input label="Why" value={reason} maxLength={250} onChange={(e) => setReason(e.target.value)} />
    </FormModal>
  );
}
