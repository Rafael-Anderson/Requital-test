"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Ban, Camera, FileText, PackageCheck, PackageX, Pencil, Plus, Printer, ScanBarcode, Send, Trash2, Truck, Undo2 } from "lucide-react";
import { cancelPurchaseOrder, getSupplier } from "@/lib/api";
import { buying, costText, countText, dayText, nextStep, openPaper, paperUrl, quantityText, type Purchase, type PurchaseLine } from "@/lib/buying";
import { useAct, useLoad } from "@/lib/useBuying";
import { useAuth } from "@/lib/auth-context";
import { isAdminOrManager } from "@/lib/access";
import { confirmDialog, promptDialog } from "@/lib/dialogs";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { CardRowMenu, type CardMenuItem } from "@/components/ui/CardList";
import Modal from "@/components/ui/Modal";
import ActionBar from "@/components/phone/ActionBar";
import Money from "@/components/Money";
import PurchaseOrderStatusBadge from "@/components/PurchaseOrderStatusBadge";
import ReceivePurchaseOrderModal from "@/components/ReceivePurchaseOrderModal";
import ScanReceiveModal from "@/components/ScanReceiveModal";
import Frame from "@/components/buying/Frame";
import PayModal from "@/components/buying/PayModal";
import PrivatePhoto from "@/components/buying/PrivatePhoto";
import SendPaperModal from "@/components/buying/SendPaperModal";
import { CloseShortModal, ComplaintModal, CostModal, leftOnReceipt, TakeBackModal } from "@/components/buying/OrderModals";
import { BillChip, Chain, Chip, Fact, HEADING, LINK, NoteList, NotSet, Rate, Section, smallText, ThreeWay } from "@/components/buying/parts";

type Open = "send" | "receive" | "scan" | "pay" | "short" | "cost" | "complaint" | { back: number } | { photo: number } | null;

export default function OrderPage() {
  const id = Number(useParams<{ id: string }>().id);
  const router = useRouter();
  const { user } = useAuth();
  const manages = isAdminOrManager(user);
  const { data: po, error, reload, setData } = useLoad(() => buying.order(id), String(id));
  const { busy, act } = useAct();
  const [open, setOpen] = useState<Open>(null);

  if (!po)
    return (
      <Frame title="Order" back="/buying/orders">
        {error ? <LoadFailed what="this order" onRetry={reload} /> : <TableSkeleton rows={5} cols={4} />}
      </Frame>
    );

  const next = nextStep(po, manages);
  const run = async (work: () => Promise<Purchase>, done: string) => {
    const answer = await act(work, done);
    if (answer) setData(answer);
  };
  const draft = po.status === "draft";
  const coming = po.status === "sent" || po.status === "partially_received";
  const billUrl = `/buying/bills/new?supplier=${po.supplierId}&order=${po.id}`;

  async function decide(yes: boolean) {
    const note = await promptDialog({
      title: yes ? "Approve this order" : "Refuse this order",
      message: yes ? "Add a note if you like." : "Say what should change.",
      confirmLabel: yes ? "Approve" : "Refuse",
    });
    if (note !== null) await run(() => buying.decide(id, yes, note.trim() || undefined), yes ? "Order approved" : "Order refused");
  }
  async function ask() {
    const note = await promptDialog({ title: "Ask for approval", message: "Add a note for the person who decides, if you like.", confirmLabel: "Ask" });
    if (note !== null) await run(() => buying.askApproval(id, note.trim() || undefined), "Approval asked");
  }
  async function cancel() {
    if (!(await confirmDialog({ message: `Cancel ${po!.poNumber}? The supplier is not told by Requital.`, confirmLabel: "Cancel order", cancelLabel: "Keep it", destructive: true }))) return;
    if (await act(() => cancelPurchaseOrder(id), "Order cancelled")) reload();
  }

  const main: ReactNode = (() => {
    switch (next.action) {
      case "send":
        return (
          <Button variant="primary" onClick={() => setOpen("send")}>
            <Send className="size-4" />
            Send order
          </Button>
        );
      case "askApproval":
        return (
          <Button variant="primary" loading={busy} onClick={ask}>
            Ask for approval
          </Button>
        );
      case "decide":
        return (
          <>
            <Button variant="secondary" disabled={busy} onClick={() => decide(false)}>
              Refuse
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => decide(true)}>
              Approve
            </Button>
          </>
        );
      case "changeLines":
        return (
          <Button variant="primary" onClick={() => router.push(`/buying/orders/${id}/edit`)}>
            <Pencil className="size-4" />
            Change order
          </Button>
        );
      case "receive":
        return (
          <Button variant="primary" onClick={() => setOpen("receive")}>
            <PackageCheck className="size-4" />
            Receive goods
          </Button>
        );
      case "addBill":
        return (
          <Button variant="primary" onClick={() => router.push(billUrl)}>
            <Plus className="size-4" />
            Add bill
          </Button>
        );
      case "openBill":
        return (
          <Button variant="primary" onClick={() => router.push(`/buying/bills/${next.billId}`)}>
            <FileText className="size-4" />
            Open bill
          </Button>
        );
      case "pay":
        return (
          <Button variant="primary" onClick={() => setOpen("pay")}>
            Record payment
          </Button>
        );
      default:
        return null;
    }
  })();

  const more: CardMenuItem[] = [
    { label: "Open the PDF", icon: <Printer className="size-3.5" />, onClick: () => void act(() => openPaper(paperUrl.order(id), `${po.poNumber}.pdf`)) },
    ...(draft ? [{ label: "Change order", icon: <Pencil className="size-3.5" />, onClick: () => router.push(`/buying/orders/${id}/edit`) }] : []),
    ...(coming ? [{ label: "Send again", icon: <Send className="size-3.5" />, onClick: () => setOpen("send") }] : []),
    ...(coming ? [{ label: "Scan to receive", icon: <ScanBarcode className="size-3.5" />, onClick: () => setOpen("scan") }] : []),
    ...(coming && next.action !== "receive" ? [{ label: "Receive goods", icon: <PackageCheck className="size-3.5" />, onClick: () => setOpen("receive") }] : []),
    ...(!draft && po.status !== "cancelled" && next.action !== "addBill" ? [{ label: "Add bill", icon: <FileText className="size-3.5" />, onClick: () => router.push(billUrl) }] : []),
    ...(!draft && po.status !== "cancelled" ? [{ label: "Add a shared cost", icon: <Truck className="size-3.5" />, onClick: () => setOpen("cost") }] : []),
    { label: "Write down a complaint", icon: <Camera className="size-3.5" />, onClick: () => setOpen("complaint") },
    ...(po.status === "partially_received" ? [{ label: "Close without the rest", icon: <PackageX className="size-3.5" />, onClick: () => setOpen("short") }] : []),
    ...(draft || po.status === "sent" ? [{ label: "Cancel order", icon: <Ban className="size-3.5" />, onClick: () => void cancel(), danger: true }] : []),
  ];

  const costs = po.costs.filter((c) => !c.voidedAt);
  const toPay = next.billId ? po.bills.filter((b) => b.id === next.billId) : [];

  return (
    <Frame
      title={po.poNumber}
      back="/buying/orders"
      under={
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-text-secondary dark:text-zinc-300">
          <PurchaseOrderStatusBadge status={po.status} />
          <Link href={`/buying/suppliers/${po.supplierId}`} className={LINK}>
            {po.supplier?.name}
          </Link>
          <span className="text-text-muted dark:text-zinc-400">for {po.outlet?.name}</span>
        </div>
      }
      actions={<CardRowMenu label="More actions" items={more} />}
    >
      <div className="space-y-5">
        <Card className="!px-2 sm:!px-5">
          <Chain steps={po.steps} />
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-page px-4 py-3 max-sm:mx-2 dark:bg-white/5">
            <p className="min-w-0 text-sm text-text-primary dark:text-zinc-100">
              {next.action && <span className="font-bold">What comes next: </span>}
              {next.text}
            </p>
            {main && <div className="flex gap-2 max-md:hidden">{main}</div>}
          </div>
          {po.approvalState.state && (
            <p className={`mt-3 px-2 ${smallText}`}>
              {po.approvalState.state === "needed" ? `Approval asked by ${po.approvalState.askedBy ?? "someone"}.` : `${po.approvalState.state === "approved" ? "Approved" : "Refused"} by ${po.approvalState.by ?? "someone"} on ${dayText(po.approvalState.at)}.`}
              {po.approvalState.note ? ` "${po.approvalState.note}"` : ""}
            </p>
          )}
        </Card>

        <NoteList notes={po.warnings} />

        <Card>
          <h2 className={`mb-3 ${HEADING}`}>Items</h2>
          <Lines po={po} />
          <Totals po={po} />
        </Card>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Section
            title="Bills"
            action={
              !draft && po.status !== "cancelled" ? (
                <Button size="sm" onClick={() => router.push(billUrl)}>
                  <Plus className="size-3.5" />
                  Add bill
                </Button>
              ) : undefined
            }
          >
            {po.bills.length === 0 ? (
              <p className={smallText}>No bill yet. Add it when the supplier sends one: type it, upload it or take a photo.</p>
            ) : (
              <ul className="divide-y divide-border-light dark:divide-white/10">
                {po.bills.map((b) => (
                  <li key={b.id}>
                    <Link href={`/buying/bills/${b.id}`} className="-mx-2 flex min-h-11 items-center justify-between gap-3 rounded-lg px-2 py-2.5 hover:bg-page dark:hover:bg-white/5">
                      <span className="min-w-0 text-sm">
                        <span className="block truncate font-semibold text-text-primary dark:text-zinc-100">{b.supplierNumber ?? b.number}</span>
                        <span className="text-text-muted dark:text-zinc-400">
                          {b.kind === "credit" ? "Credit note, " : ""}
                          {dayText(b.billDate)}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-3 text-sm font-semibold">
                        <Money amount={b.total} currency={b.currency} />
                        <BillChip state={b.state} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Received">
            {po.receipts.length === 0 ? (
              <p className={smallText}>Nothing received yet.</p>
            ) : (
              <ul className="space-y-3">
                {po.receipts.map((r) => {
                  const taken = !!r.reversesReceiptId;
                  const canTake = !taken && leftOnReceipt(r, po.receipts).some((l) => l.left > 0);
                  return (
                    <li key={r.id} className="rounded-xl border border-border p-3 text-sm dark:border-white/10">
                      <div className="flex items-start justify-between gap-2">
                        <span className="min-w-0">
                          <span className="block font-semibold text-text-primary dark:text-zinc-100">
                            {taken ? "Taken back " : ""}
                            {new Date(r.receivedAt).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                          </span>
                          {r.deliveryNoteRef && <span className="text-text-muted dark:text-zinc-400">Delivery note {r.deliveryNoteRef}</span>}
                        </span>
                        {canTake && (
                          <Button size="sm" onClick={() => setOpen({ back: r.id })}>
                            <Undo2 className="size-3.5" />
                            Take back
                          </Button>
                        )}
                      </div>
                      <ul className="mt-1.5 space-y-0.5 text-text-secondary dark:text-zinc-300">
                        {r.lines.map((l) => (
                          <li key={l.id}>
                            {countText(Math.abs(l.quantity))} × {po.lines.find((x) => x.id === l.poLineId)?.description ?? "Item"} at <Rate amount={l.unitCost} currency={r.currency} />
                            {!!l.overQuantity && <span className="text-warning-text dark:text-amber-300">, {countText(l.overQuantity)} more than ordered</span>}
                          </li>
                        ))}
                      </ul>
                      {r.note && <p className="mt-1 text-text-muted dark:text-zinc-400">{r.note}</p>}
                    </li>
                  );
                })}
              </ul>
            )}
            {po.closedShortAt && (
              <p className={`mt-3 ${smallText}`}>
                Closed without the rest on {dayText(po.closedShortAt)}
                {po.closedShortNote ? `: ${po.closedShortNote}` : "."}
              </p>
            )}
          </Section>

          {(costs.length > 0 || !draft) && po.status !== "cancelled" && (
            <Section
              title="Shared costs"
              action={
                <Button size="sm" onClick={() => setOpen("cost")}>
                  <Plus className="size-3.5" />
                  Add cost
                </Button>
              }
            >
              {costs.length === 0 ? (
                <p className={smallText}>Freight, customs or another cost for the whole order. It is shared over the items, so you see what each one really costs.</p>
              ) : (
                <ul className="divide-y divide-border-light dark:divide-white/10">
                  {costs.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                      <span className="min-w-0">
                        <span className="block font-semibold text-text-primary dark:text-zinc-100">{costText(c)}</span>
                        <span className="text-text-muted dark:text-zinc-400">Shared by {c.splitBy}</span>
                      </span>
                      <span className="flex items-center gap-1.5 font-semibold">
                        <Money amount={c.amount} currency={c.currency} />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void run(() => buying.removeCost(id, c.id), "Cost removed")}
                          aria-label={`Remove ${costText(c)}`}
                          className="flex size-8 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-danger-bg hover:text-danger-text max-md:size-11 dark:hover:bg-red-950"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}

          <Section title="About this order">
            <dl className="grid grid-cols-2 gap-4">
              <Fact label="Expected on">{po.expectedAt ? dayText(po.expectedAt) : <NotSet />}</Fact>
              <Fact label="Sent">{po.sentAt ? `${dayText(po.sentAt)}${po.emailedAt ? " by email" : ""}` : "Not yet"}</Fact>
              {po.request && (
                <Fact label="Price request">
                  <Link href={`/buying/requests/${po.request.id}`} className={LINK}>
                    {po.request.number}
                  </Link>
                </Fact>
              )}
              {po.notes && (
                <div className="col-span-2">
                  <Fact label="Note for the supplier">{po.notes}</Fact>
                </div>
              )}
            </dl>
            {po.complaints.length > 0 && (
              <ul className="mt-4 space-y-2 border-t border-border-light pt-3 dark:border-white/10">
                {po.complaints.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <Chip tone={c.status === "open" ? "warn" : "quiet"}>{c.status === "open" ? "Complaint" : "Solved"}</Chip>
                    <span className="min-w-0 flex-1 break-words">{c.text}</span>
                    {c.hasPhoto && (
                      <Button size="sm" onClick={() => setOpen({ photo: c.id })}>
                        Photo
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>

      <ActionBar on={!!main} desktop="hidden">
        {main}
      </ActionBar>

      {open === "send" && <SendOrder po={po} onClose={() => setOpen(null)} onDone={setData} />}
      {open === "receive" && (
        <ReceivePurchaseOrderModal
          po={po}
          overPercent={po.overReceivePercent}
          lineHint={(lineId) => {
            const l = po.lines.find((x) => x.id === lineId);
            return l?.unitName && l.unitFactor && l.unitFactor > 1 ? `Count single pieces: one ${l.unitName} is ${countText(l.unitFactor)}.` : null;
          }}
          onClose={() => setOpen(null)}
          onReceived={reload}
        />
      )}
      {open === "scan" && <ScanReceiveModal po={po} onClose={() => setOpen(null)} onReceived={reload} />}
      {open === "pay" && toPay.length > 0 && <PayModal bills={toPay} onClose={() => setOpen(null)} onPaid={reload} />}
      {open === "short" && <CloseShortModal order={po} onClose={() => setOpen(null)} onDone={reload} />}
      {open === "cost" && <CostModal order={po} onClose={() => setOpen(null)} onDone={reload} />}
      {open === "complaint" && <ComplaintModal supplierId={po.supplierId} poId={po.id} onClose={() => setOpen(null)} onDone={reload} />}
      {open && typeof open === "object" && "back" in open && <TakeBackModal order={po} receipt={po.receipts.find((r) => r.id === open.back)!} onClose={() => setOpen(null)} onDone={reload} />}
      {open && typeof open === "object" && "photo" in open && (
        <Modal onClose={() => setOpen(null)} size="md" title="Photo of the complaint">
          <PrivatePhoto path={paperUrl.complaint(open.photo)} alt="Photo of the complaint" className="mx-auto max-h-[70vh] rounded-xl" />
        </Modal>
      )}
    </Frame>
  );
}

// The supplier's email is only asked for when somebody is about to send.
function SendOrder({ po, onClose, onDone }: { po: Purchase; onClose: () => void; onDone: (p: Purchase) => void }) {
  const { data, error } = useLoad(() => getSupplier(po.supplierId), String(po.supplierId));
  if (!data && !error) return null;
  const contact = data?.contacts.find((c) => c.isPrimary && c.email) ?? data?.contacts.find((c) => c.email);
  return (
    <SendPaperModal
      title={`Send ${po.poNumber}`}
      supplier={po.supplier?.name ?? "the supplier"}
      email={contact?.email ?? null}
      pdf={paperUrl.order(po.id)}
      pdfName={`${po.poNumber}.pdf`}
      onClose={onClose}
      onSend={async (d) => onDone(await buying.sendOrder(po.id, d))}
    />
  );
}

const lineQuantity = (l: PurchaseLine) => quantityText(l.unitName ? (l.unitQuantity ?? l.quantityOrdered) : l.quantityOrdered, l.unitName, l.unitFactor);

function Lines({ po }: { po: Purchase }) {
  const priced = (l: PurchaseLine) => (
    <>
      <Rate amount={l.unitPrice ?? l.unitCost} currency={l.currency} />
      {Number(l.discountPercent) > 0 && <span className="text-text-muted dark:text-zinc-400"> less {Number(l.discountPercent)}%</span>}
    </>
  );
  const real = (l: PurchaseLine) =>
    l.fullUnitCost ? (
      <span className="block text-xs text-text-muted dark:text-zinc-400">
        <Rate amount={l.fullUnitCost} currency={l.currency} /> each with shared costs
      </span>
    ) : null;
  return (
    <>
      <ul className="space-y-4 lg:hidden">
        {po.lines.map((l) => (
          <li key={l.id} className="border-t border-border-light pt-3 first:border-0 first:pt-0 dark:border-white/10">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 text-[15px] font-semibold text-text-primary dark:text-zinc-100">{l.description}</span>
              <span className="shrink-0 text-sm font-bold">
                <Money amount={l.lineTotal} currency={l.currency} />
              </span>
            </div>
            <p className={`mb-2 ${smallText}`}>
              {lineQuantity(l)} at {priced(l)}
            </p>
            {real(l)}
            <ThreeWay ordered={l.quantityOrdered} received={l.quantityReceived} billed={l.quantityBilled} />
          </li>
        ))}
      </ul>
      <table className="hidden w-full text-sm lg:table [&_td.text-end]:whitespace-nowrap">
        <thead>
          <tr className="text-[13px] font-medium text-text-secondary dark:text-zinc-400 [&>th]:pb-2 [&>th]:font-medium">
            <th className="text-start">Item</th>
            <th className="text-start">Quantity</th>
            <th className="text-end">Price</th>
            <th className="w-72 px-4 text-center">Ordered, received, billed</th>
            <th className="text-end">Tax</th>
            <th className="text-end">Amount</th>
          </tr>
        </thead>
        <tbody>
          {po.lines.map((l) => (
            <tr key={l.id} className="border-t border-border-light align-middle dark:border-white/10 [&>td]:py-2.5">
              <td className="pe-3">
                <span className="font-semibold text-text-primary dark:text-zinc-100">{l.description}</span>
                {l.supplierSku && <span className="block text-xs text-text-muted dark:text-zinc-400">Their code {l.supplierSku}</span>}
              </td>
              <td>{lineQuantity(l)}</td>
              <td className="text-end tabular-nums">
                {priced(l)}
                {real(l)}
              </td>
              <td className="px-4">
                <ThreeWay ordered={l.quantityOrdered} received={l.quantityReceived} billed={l.quantityBilled} />
              </td>
              <td className="text-end tabular-nums">{l.taxRate === null ? <span className="text-text-muted">Not known</span> : `${Number(l.taxRate)}%`}</td>
              <td className="text-end font-semibold tabular-nums">
                <Money amount={l.lineTotal} currency={l.currency} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Totals({ po }: { po: Purchase }) {
  const row = (label: string, value: ReactNode, strong = false) => (
    <div className={`flex justify-between gap-6 ${strong ? "border-t border-border pt-1.5 text-base font-bold text-text-primary dark:border-white/10 dark:text-zinc-50" : "text-text-secondary dark:text-zinc-300"}`}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  return (
    <dl className="ms-auto mt-4 w-full max-w-72 space-y-1 text-sm tabular-nums">
      {row("Goods", <Money amount={po.subtotal} currency={po.currency} />)}
      {row("Tax", po.taxTotal === null ? "Not known" : <Money amount={po.taxTotal} currency={po.currency} />)}
      {row("Total", <Money amount={po.total} currency={po.currency} />, true)}
    </dl>
  );
}
