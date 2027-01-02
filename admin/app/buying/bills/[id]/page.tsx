"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Ban, Pencil } from "lucide-react";
import { ApiError } from "@/lib/api";
import { buying, countText, dayText, EXPENSE_LABELS, METHOD_LABELS, taxText, type BillDetail, type BillLine, type PayMethod } from "@/lib/buying";
import { useAct, useLoad } from "@/lib/useBuying";
import { confirmDialog, promptDialog } from "@/lib/dialogs";
import Button from "@/components/ui/Button";
import PaperLabel from "@/components/money/PaperLabel";
import Card from "@/components/ui/Card";
import { CardRowMenu } from "@/components/ui/CardList";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import ActionBar from "@/components/phone/ActionBar";
import Money from "@/components/Money";
import Frame from "@/components/buying/Frame";
import Paper from "@/components/buying/Paper";
import PayModal from "@/components/buying/PayModal";
import { BILL_MEANING, BillChip, Fact, HEADING, LINK, NotSet, Rate, Section, smallText, ThreeWay } from "@/components/buying/parts";

export default function BillPage() {
  const id = Number(useParams<{ id: string }>().id);
  const router = useRouter();
  const { data: b, error, reload, setData } = useLoad(() => buying.bill(id), String(id));
  const { busy, act, toast } = useAct();
  const [paying, setPaying] = useState(false);

  if (!b)
    return (
      <Frame title="Bill" back="/buying/bills">
        {error ? <LoadFailed what="this bill" onRetry={reload} /> : <TableSkeleton rows={5} cols={4} />}
      </Frame>
    );

  const credit = b.kind === "credit";
  const word = credit ? "credit note" : "bill";
  const payable = b.status === "confirmed" && Number(b.left) > 0;

  async function confirm(sameNumberIsFine = false) {
    try {
      setData(await buying.confirmBill(id, sameNumberIsFine));
      toast(`${b!.number} confirmed`);
    } catch (e) {
      if (e instanceof ApiError && e.code === "duplicate_bill" && !sameNumberIsFine) {
        if (await confirmDialog({ title: "Is this bill here already?", message: `${e.message} Confirm this one too?`, confirmLabel: "Confirm it too", cancelLabel: "Go back" })) await confirm(true);
      } else toast(e instanceof Error ? e.message : "Could not confirm it", "error");
    }
  }
  async function accept() {
    const note = await promptDialog({ title: "Accept the difference", message: "The bill then counts as fine to pay. Say why, for whoever looks later.", confirmLabel: "It is fine" });
    if (note === null) return;
    const now = await act(() => buying.looked(id, note.trim() || undefined), "Difference accepted");
    if (now) setData(now);
  }
  async function cancel() {
    const reason = await promptDialog({ title: `Cancel this ${word}`, message: "It stays in the list as cancelled and does not count any more. Say why.", confirmLabel: `Cancel ${word}` });
    if (!reason?.trim()) return;
    const now = await act(() => buying.voidBill(id, reason.trim()), "Cancelled");
    if (now) setData(now);
  }

  const main =
    b.status === "draft" ? (
      <Button variant="primary" loading={busy} onClick={() => void act(() => confirm())}>
        Confirm {word}
      </Button>
    ) : b.state === "look" && b.mayPay ? (
      <>
        <Button disabled={busy} onClick={() => void accept()}>
          Accept the difference
        </Button>
        <Button variant="primary" onClick={() => setPaying(true)}>
          Record payment
        </Button>
      </>
    ) : payable && b.mayPay ? (
      <Button variant="primary" onClick={() => setPaying(true)}>
        {credit ? "Money came back" : "Record payment"}
      </Button>
    ) : null;

  return (
    <Frame
      title={b.supplierNumber ?? b.number}
      back="/buying/bills"
      under={
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
          <BillChip state={b.state} />
          <Link href={`/buying/suppliers/${b.supplierId}`} className={LINK}>
            {b.supplierName}
          </Link>
          <span className="text-text-muted dark:text-zinc-400">
            {credit ? "Credit note " : ""}
            {b.supplierNumber ? b.number : ""}
          </span>
        </div>
      }
      actions={
        <>
          {main && <div className="flex gap-2 max-md:hidden">{main}</div>}
          {b.status !== "void" && (
            <CardRowMenu
              label="More actions"
              items={[
                ...(b.status === "draft" ? [{ label: `Change ${word}`, icon: <Pencil className="size-3.5" />, onClick: () => router.push(`/buying/bills/${id}/edit`) }] : []),
                { label: `Cancel ${word}`, icon: <Ban className="size-3.5" />, onClick: () => void cancel(), danger: true },
              ]}
            />
          )}
        </>
      }
    >
      <div className={b.files.length ? "grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]" : "space-y-5"}>
        <div className="min-w-0 space-y-5">
          <Verdict b={b} />
          <Card>
            <h2 className={`mb-3 ${HEADING}`}>Lines</h2>
            <Lines b={b} />
          </Card>
        </div>
        <div className="space-y-5">
          {b.files.length > 0 && (
            <Section title="The paper">
              <Paper files={b.files} />
            </Section>
          )}
          <Section title={credit ? "Used and paid back" : "Payments"}>
            {b.payments.length === 0 ? (
              <p className={smallText}>{credit ? "Not used yet. It can pay another bill of this supplier." : "Nothing paid yet."}</p>
            ) : (
              <ul className="divide-y divide-border-light text-sm dark:divide-white/10">
                {b.payments.map((p) => (
                  <li key={p.id} className="flex justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className="block font-semibold text-text-primary dark:text-zinc-100">{dayText(p.paidOn)}</span>
                      <span className="text-text-muted dark:text-zinc-400">
                        {METHOD_LABELS[p.method as PayMethod]}
                        {p.reference ? `, ${p.reference}` : ""}
                      </span>
                    </span>
                    <span className="font-semibold">
                      <Money amount={p.amount} currency={b.currency} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {payable && (
              <p className="mt-2 flex justify-between border-t border-border pt-2 text-sm font-bold dark:border-white/10">
                Left
                <Money amount={b.left} currency={b.currency} />
              </p>
            )}
          </Section>
          <Section title={`About this ${word}`}>
            <dl className="grid grid-cols-2 gap-4">
              <Fact label="Date on it">{dayText(b.billDate)}</Fact>
              {!credit && <Fact label="Pay before">{b.dueDate ? dayText(b.dueDate) : <NotSet />}</Fact>}
              <Fact label="Added by">{b.createdBy ?? "Someone who left"}</Fact>
              {b.confirmedAt && <Fact label="Confirmed by">{`${b.confirmedBy ?? "Someone who left"}, ${dayText(b.confirmedAt)}`}</Fact>}
              {b.note && (
                <div className="col-span-2">
                  <Fact label="Note">{b.note}</Fact>
                </div>
              )}
              {b.voidReason && (
                <div className="col-span-2">
                  <Fact label="Cancelled because">{b.voidReason}</Fact>
                </div>
              )}
            </dl>
            <PaperLabel source="supplierbill" sourceId={b.id} className="mt-4" />
          </Section>
        </div>
      </div>
      <ActionBar on={!!main} desktop="hidden">
        {main}
      </ActionBar>
      {paying && <PayModal bills={[b]} onClose={() => setPaying(false)} onPaid={reload} />}
    </Frame>
  );
}

// Pay, Wait or Look, with the reason in words.
function Verdict({ b }: { b: BillDetail }) {
  const meaning = BILL_MEANING[b.state];
  if (!meaning && !b.problems.length && !b.looked) return null;
  const tone =
    b.state === "look" ? "border-danger-text/30 bg-danger-bg dark:bg-red-500/10" : b.state === "wait" ? "border-[#d99a2b]/40 bg-warning-bg dark:bg-amber-500/10" : "border-accent-mid bg-accent-tint dark:border-accent/30 dark:bg-accent/10";
  return (
    <div className={`rounded-[18px] border px-5 py-4 text-sm ${tone}`}>
      {meaning && <p className="font-bold text-text-primary dark:text-zinc-50">{b.lines.some((l) => l.poLineId) || b.state !== "pay" ? meaning : "This bill has no order to compare with."}</p>}
      {b.problems.length > 0 && (
        <ul className="mt-2 space-y-1">
          {b.problems.map((p, i) => (
            <li key={i}>
              <span className="font-semibold">{p.line}:</span> {p.text}
            </li>
          ))}
        </ul>
      )}
      {b.looked && (
        <p className="mt-2 text-text-secondary dark:text-zinc-300">
          {b.looked.by ?? "Someone"} accepted this on {dayText(b.looked.at)}
          {b.looked.note ? `: "${b.looked.note}"` : "."}
        </p>
      )}
    </div>
  );
}

const forWhat = (l: BillLine) => (l.poNumber ? l.poNumber : l.category ? EXPENSE_LABELS[l.category] : "Item without an order");
const amountText = (l: BillLine) => `${countText(l.quantity)}${l.unitName ? ` × ${l.unitName}` : l.stockUnit ? ` ${l.stockUnit}` : ""}`;

function Lines({ b }: { b: BillDetail }) {
  const orderPrice = (l: BillLine) =>
    l.check && Math.abs(Number(l.check.orderPrice) - Number(l.unitPrice)) > 0.00005 ? (
      <span className="block text-xs font-semibold text-warning-text dark:text-amber-300">
        Ordered at <Rate amount={l.check.orderPrice} currency={b.currency} />
      </span>
    ) : null;
  const what = (l: BillLine) =>
    l.poId ? (
      <Link href={`/buying/orders/${l.poId}`} className={LINK}>
        {l.poNumber}
      </Link>
    ) : (
      <span className="text-text-muted dark:text-zinc-400">{forWhat(l)}</span>
    );
  return (
    <>
      <ul className="space-y-4 md:hidden">
        {b.lines.map((l) => (
          <li key={l.id} className="border-t border-border-light pt-3 text-sm first:border-0 first:pt-0 dark:border-white/10">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 text-[15px] font-semibold text-text-primary dark:text-zinc-100">{l.description}</span>
              <span className="shrink-0 font-bold">
                <Money amount={l.lineTotal} currency={b.currency} />
              </span>
            </div>
            <p className="text-text-muted dark:text-zinc-400">
              {amountText(l)} at <Rate amount={l.unitPrice} currency={b.currency} />, {taxText(l.taxKind, l.taxRate)}
            </p>
            <div className="mb-2 mt-0.5">
              {what(l)}
              {orderPrice(l)}
            </div>
            {l.check && <ThreeWay {...l.check} />}
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm [&_td.text-end]:whitespace-nowrap">
          <thead>
            <tr className="text-[13px] text-text-secondary dark:text-zinc-400 [&>th]:pb-2 [&>th]:font-medium">
              <th className="text-start">Line</th>
              <th className="px-3 text-start">Quantity</th>
              <th className="text-end">Price</th>
              <th className="w-60 px-4 text-center">Ordered, received, billed</th>
              <th className="text-end">Tax</th>
              <th className="ps-3 text-end">Amount</th>
            </tr>
          </thead>
          <tbody>
            {b.lines.map((l) => (
              <tr key={l.id} className="border-t border-border-light align-middle dark:border-white/10 [&>td]:py-2.5">
                <td>
                  <span className="font-semibold text-text-primary dark:text-zinc-100">{l.description}</span>
                  <span className="block text-[13px]">{what(l)}</span>
                </td>
                <td className="whitespace-nowrap px-3">{amountText(l)}</td>
                <td className="text-end tabular-nums">
                  <Rate amount={l.unitPrice} currency={b.currency} />
                  {orderPrice(l)}
                </td>
                <td className="px-4">{l.check ? <ThreeWay {...l.check} /> : <span className="block text-center text-text-muted">No order</span>}</td>
                <td className="text-end">{taxText(l.taxKind, l.taxRate)}</td>
                <td className="ps-3 text-end font-semibold tabular-nums">
                  <Money amount={l.lineTotal} currency={b.currency} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="ms-auto mt-4 w-full max-w-72 space-y-1 text-sm tabular-nums">
        {(
          [
            ["Before tax", b.subtotal],
            ["Tax", b.taxTotal],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="flex justify-between text-text-secondary dark:text-zinc-300">
            <dt>{k}</dt>
            <dd>
              <Money amount={v} currency={b.currency} />
            </dd>
          </div>
        ))}
        <div className="flex justify-between border-t border-border pt-1.5 text-base font-bold text-text-primary dark:border-white/10 dark:text-zinc-50">
          <dt>Total</dt>
          <dd>
            <Money amount={b.total} currency={b.currency} />
          </dd>
        </div>
      </dl>
    </>
  );
}
