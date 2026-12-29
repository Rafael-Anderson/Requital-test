"use client";

import { useState } from "react";
import Link from "next/link";
import { Undo2 } from "lucide-react";
import { buying, dayText, METHOD_LABELS, type SupplierPayment } from "@/lib/buying";
import { useAct, useLoad } from "@/lib/useBuying";
import { promptDialog } from "@/lib/dialogs";
import Button from "@/components/ui/Button";
import { CardList, CardListItem, CardRowMenu } from "@/components/ui/CardList";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/Table";
import Money from "@/components/Money";
import Frame, { Hint } from "@/components/buying/Frame";
import { Chip, LINK, ListEmpty, smallText } from "@/components/buying/parts";

export default function PaymentsPage() {
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad(() => buying.payments({ page }), String(page));
  const { act } = useAct();

  async function undo(p: SupplierPayment) {
    const reason = await promptDialog({ title: `Take back ${p.number}`, message: "The bills are open again. The payment stays in the list, crossed out. Say why.", confirmLabel: "Take back" });
    if (!reason?.trim()) return;
    if (await act(() => buying.voidPayment(p.id, reason.trim()), "Payment taken back")) reload();
  }
  const how = (p: SupplierPayment) => `${METHOD_LABELS[p.method]}${p.creditNumber ? ` ${p.creditNumber}` : ""}`;
  const bills = (p: SupplierPayment) =>
    p.parts.map((x, i) => (
      <span key={x.billId}>
        {i > 0 && ", "}
        <Link href={`/buying/bills/${x.billId}`} className={LINK}>
          {x.supplierNumber ?? x.billNumber}
        </Link>
      </span>
    ));

  return (
    <Frame title="Payments">
      <Hint>Every payment to a supplier that somebody wrote down here. To add one, open Bills and choose what you paid.</Hint>
      {!data ? (
        error ? <LoadFailed what="payments" onRetry={reload} /> : <TableSkeleton rows={4} cols={6} />
      ) : data.payments.length === 0 ? (
        <ListEmpty title="No payments yet" text="When you have paid a bill, record it from the bill." />
      ) : (
        <>
          <CardList>
            {data.payments.map((p) => (
              <CardListItem key={p.id} openLabel={p.number} actions={p.voidedAt ? <Chip tone="quiet">Taken back</Chip> : <CardRowMenu label={`More actions for ${p.number}`} items={[{ label: "Take back", icon: <Undo2 className="size-3.5" />, onClick: () => void undo(p), danger: true }]} />}>
                <div className="truncate text-[15px] font-semibold text-text-primary dark:text-zinc-100">{p.supplierName}</div>
                <div className={`text-sm font-bold ${p.voidedAt ? "line-through opacity-60" : ""}`}>
                  {p.direction === "in" && "Came back: "}
                  <Money amount={p.amount} currency={p.currency} />
                </div>
                <div className={smallText}>
                  {dayText(p.paidOn)}, {how(p)}
                  {p.reference ? `, ${p.reference}` : ""}
                </div>
                <div className="relative z-10 text-sm">{bills(p)}</div>
              </CardListItem>
            ))}
          </CardList>
          <Table className="hidden md:block [&_td.text-end]:whitespace-nowrap">
            <THead>
              <TR>
                <TH className="text-start">Number</TH>
                <TH className="text-start">Date</TH>
                <TH className="text-start">Supplier</TH>
                <TH className="text-start">How</TH>
                <TH className="text-start">Bills</TH>
                <TH className="text-end">Amount</TH>
                <TH className="w-32"></TH>
              </TR>
            </THead>
            <TBody>
              {data.payments.map((p) => (
                <TR key={p.id}>
                  <TD className="font-semibold">{p.number}</TD>
                  <TD>{dayText(p.paidOn)}</TD>
                  <TD>{p.supplierName}</TD>
                  <TD>
                    {how(p)}
                    {p.reference && <div className="text-xs text-text-muted dark:text-zinc-400">{p.reference}</div>}
                  </TD>
                  <TD>{bills(p)}</TD>
                  <TD className={`text-end font-semibold ${p.voidedAt ? "line-through opacity-60" : ""}`}>
                    {p.direction === "in" && <span className="block text-xs font-normal text-text-muted">Came back</span>}
                    <Money amount={p.amount} currency={p.currency} />
                  </TD>
                  <TD className="text-end">
                    {p.voidedAt ? (
                      <Chip tone="quiet">Taken back</Chip>
                    ) : (
                      <Button size="sm" onClick={() => void undo(p)}>
                        <Undo2 className="size-3.5" />
                        Take back
                      </Button>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          {(page > 1 || data.more) && (
            <div className="mt-4 flex justify-between">
              <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button disabled={!data.more} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </Frame>
  );
}
