"use client";

import { Suspense, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Ban, Copy, FileText, LayoutTemplate, MapPin, Pencil, Printer, Send, ShoppingBag, ThumbsUp } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { dayText, openPaper } from "@/lib/buying";
import { askLimits } from "@/lib/company-limits";
import { HOME, INVOICE_LABELS, pdfPath, sales, type Quote } from "@/lib/company-sales";
import { confirmDialog } from "@/lib/dialogs";
import { useAct, useLoad } from "@/lib/useBuying";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import { CardRowMenu, type CardMenuItem } from "@/components/ui/CardList";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import ActionBar from "@/components/phone/ActionBar";
import BillSummary from "@/components/company/BillSummary";
import Frame from "@/components/company/Frame";
import { AcceptModal, DeliveryModal, QuoteDocument, TemplateModal } from "@/components/company/QuoteModals";
import { QuoteHistory, QuoteTalk } from "@/components/company/QuoteTalk";
import SendDialog, { CopyLink, WhatsAppButton } from "@/components/company/SendDialog";
import { Fact, HEADING, LINK, NotSet, QuoteChip, Section, smallText } from "@/components/company/parts";

type Open = "send" | "accept" | "delivery" | "template" | null;

export default function QuotePage() {
  const id = Number(useParams<{ id: string }>().id);
  const { data, error, reload, setData } = useLoad(() => sales.quote(id), String(id));
  if (!data)
    return (
      <Frame title="Quote" back={`${HOME}/quotes`}>
        {error ? <LoadFailed what="this quote" onRetry={reload} /> : <TableSkeleton rows={5} cols={3} />}
      </Frame>
    );
  return (
    <Suspense>
      <View q={data} onChange={setData} />
    </Suspense>
  );
}

// What the shop reads first: where it stands, in one sentence.
function standing(q: Quote): string {
  const who = q.company.name;
  switch (q.state) {
    case "draft":
      return "Only you see this. Send it when it is ready.";
    case "sent":
      return q.isChanged ? "You changed it after sending. The customer still sees the old one until you send it again." : `Waiting for ${who}. They have until ${dayText(q.validUntil)}.`;
    case "seen":
      return q.isChanged ? "You changed it after sending. The customer still sees the old one until you send it again." : `${who} opened it. They have until ${dayText(q.validUntil)}.`;
    case "accepted":
      return q.orderProblem ? `They said yes, but the order could not be made: ${q.orderProblem}` : q.order ? `They said yes. It is order #${q.order.number}.` : "They said yes.";
    case "declined":
      return "They said no. Change it and send it again, or leave it.";
    case "expired":
      return "The last day is over. Choose a later day and send it again.";
    default:
      return "You cancelled this quote. Its link does not open any more.";
  }
}

function View({ q, onChange }: { q: Quote; onChange: (q: Quote) => void }) {
  const router = useRouter();
  const { user } = useAuth();
  const asked = useSearchParams().get("send") === "1";
  const { act, busy } = useAct();
  const live = q.state !== "accepted" && q.state !== "cancelled";
  const [open, setOpen] = useState<Open>(asked && live ? "send" : null);
  const { data: company } = useLoad(() => sales.company(q.company.id), String(q.company.id));
  const waiting = q.state === "sent" || q.state === "seen";
  const fresh = !waiting || q.isChanged;
  const email = q.person?.email ?? q.company.email;
  const phone = q.person?.phone ?? q.company.phone;
  const edit = `${HOME}/quotes/${q.id}/edit`;
  const noOrder = q.state === "accepted" && !q.order;

  function close() {
    setOpen(null);
    if (asked) router.replace(`${HOME}/quotes/${q.id}`);
  }
  async function order() {
    const made = await act(() => askLimits((allow) => sales.makeOrder(q.id, allow)));
    if (made) onChange(made);
    else onChange(await sales.quote(q.id).catch(() => q));
  }
  async function copy() {
    const made = await act(() => sales.newQuote({ companyId: q.company.id, personId: q.person?.id ?? null, outletId: q.outletId, copyOf: q.id }), "Copy made");
    if (made) router.push(`${HOME}/quotes/${made.id}/edit`);
  }
  async function cancel() {
    if (!(await confirmDialog({ title: `Cancel ${q.number}?`, message: "The link stops working. Requital does not tell the customer.", confirmLabel: "Cancel quote", cancelLabel: "Keep it", destructive: true }))) return;
    const done = await act(() => sales.cancelQuote(q.id), "Quote cancelled");
    if (done) onChange(done);
  }

  const main: ReactNode = noOrder ? (
    <>
      <Button onClick={() => setOpen("delivery")}>
        <MapPin className="size-4" />
        Where and when
      </Button>
      <Button variant="primary" loading={busy} onClick={() => void order()}>
        <ShoppingBag className="size-4" />
        Make the order
      </Button>
    </>
  ) : q.order ? (
    <Link href={`/orders/${q.order.id}`}>
      <Button variant="primary" className="w-full">
        <ShoppingBag className="size-4" />
        Open order #{q.order.number}
      </Button>
    </Link>
  ) : live ? (
    <>
      <Button onClick={() => router.push(edit)}>
        <Pencil className="size-4" />
        Change
      </Button>
      {fresh ? (
        <Button variant="primary" onClick={() => setOpen("send")}>
          <Send className="size-4" />
          {q.version ? "Send the changes" : "Send"}
        </Button>
      ) : (
        <Button variant="primary" onClick={() => setOpen("accept")}>
          <ThumbsUp className="size-4" />
          They said yes
        </Button>
      )}
    </>
  ) : (
    <Button variant="primary" loading={busy} onClick={() => void copy()}>
      <Copy className="size-4" />
      Make a copy
    </Button>
  );

  const more: CardMenuItem[] = [
    { label: "Open the PDF", icon: <Printer className="size-3.5" />, onClick: () => void act(() => openPaper(pdfPath.quote(q.id), `${q.number}.pdf`)) },
    ...(live && !fresh ? [{ label: "Send again", icon: <Send className="size-3.5" />, onClick: () => setOpen("send") }] : []),
    ...(live && fresh ? [{ label: "They said yes", icon: <ThumbsUp className="size-3.5" />, onClick: () => setOpen("accept") }] : []),
    { label: "Make a copy", icon: <Copy className="size-3.5" />, onClick: () => void copy() },
    ...(user?.role !== "branch" ? [{ label: "Save as a template", icon: <LayoutTemplate className="size-3.5" />, onClick: () => setOpen("template") }] : []),
    ...(live ? [{ label: "Cancel quote", icon: <Ban className="size-3.5" />, onClick: () => void cancel(), danger: true }] : []),
  ];

  const c = q.content;
  const region = company?.addresses.find((a) => a.regionId === c.regionId)?.regionName;
  return (
    <Frame
      title={q.title ?? q.number}
      back={`${HOME}/quotes`}
      under={
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-text-secondary dark:text-zinc-300">
          <QuoteChip q={q} />
          <Link href={`${HOME}/companies/${q.company.id}`} className={LINK}>
            {q.company.name}
          </Link>
          <span className="text-text-muted dark:text-zinc-400">
            {q.number}
            {q.version > 1 ? `, version ${q.version}` : ""}
          </span>
        </div>
      }
      actions={<CardRowMenu label="More actions" items={more} />}
    >
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0 space-y-5">
          <Card>
            <p className={`text-[15px] ${q.orderProblem ? "font-medium text-danger-text dark:text-red-300" : "text-text-primary dark:text-zinc-100"}`}>{standing(q)}</p>
            <div className="mt-4 flex flex-wrap gap-2 max-md:hidden">{main}</div>
            {q.link && live && (
              <div className="mt-4 border-t border-border-light pt-4 dark:border-white/10">
                <p className={`mb-2 ${smallText}`}>The customer&apos;s page. Whoever has the link can read it and answer.</p>
                <div className="flex flex-wrap gap-2">
                  <CopyLink link={q.link} />
                  <WhatsAppButton phone={phone} text={`${q.title ?? `Quote ${q.number}`}: ${q.link}`} />
                </div>
              </div>
            )}
          </Card>
          <QuoteTalk quote={q} onChange={onChange} />
          <Card>
            <h2 className={`mb-3 ${HEADING}`}>What is on it</h2>
            <QuoteDocument quote={q} />
          </Card>
          <div className="lg:hidden">
            <Side q={q} region={region ?? null} />
          </div>
          <QuoteHistory quote={q} />
        </div>
        <aside className="max-lg:hidden">
          <Side q={q} region={region ?? null} />
        </aside>
      </div>
      <ActionBar desktop="md:hidden">
        <div className="flex w-full gap-2.5 [&>*]:flex-1">{main}</div>
      </ActionBar>
      {open === "send" && (
        <SendDialog
          title={q.version ? "Send it again" : "Send the quote"}
          email={email}
          emails={company?.people.flatMap((p) => (p.email ? [p.email] : []))}
          about="They get a link to the quote with the PDF. They can choose extras, ask a question, sign, or say no."
          onEmail={async (d) => onChange(await sales.sendQuote(q.id, d))}
          onLink={async () => onChange(await sales.sendQuote(q.id, {}))}
          onClose={close}
          onDone={() => {}}
        />
      )}
      {open === "accept" && <AcceptModal quote={q} onClose={close} onDone={onChange} />}
      {open === "delivery" && <DeliveryModal quote={q} addresses={company?.addresses} onClose={close} onDone={onChange} />}
      {open === "template" && <TemplateModal quote={q} onClose={close} />}
    </Frame>
  );
}

function Side({ q, region }: { q: Quote; region: string | null }) {
  const c = q.content;
  const currency = q.bill?.currency;
  return (
    <div className="space-y-5">
      <Section title={q.agreedTotal !== null ? "What they agreed to" : "The total"}>
        {q.agreedTotal !== null && currency && (
          <p className="mb-3 text-2xl font-bold tabular-nums text-text-primary dark:text-zinc-50">
            <Money amount={q.agreedTotal} currency={currency} />
          </p>
        )}
        <BillSummary priced={q} content={c} />
      </Section>
      {q.papers.length > 0 && (
        <Section title="Invoices">
          <ul className="divide-y divide-border-light dark:divide-white/10">
            {q.papers.map((p) => (
              <li key={p.id}>
                <Link href={`${HOME}/invoices/${p.id}`} className="-mx-2 flex min-h-11 items-center justify-between gap-3 rounded-lg px-2 py-2 text-sm hover:bg-page dark:hover:bg-white/5">
                  <span className="flex min-w-0 items-center gap-2">
                    <FileText className="size-4 shrink-0 text-text-muted" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block font-semibold text-text-primary dark:text-zinc-100">{p.number}</span>
                      <span className={smallText}>
                        {INVOICE_LABELS[p.kind]}
                        {p.kind === "invoice" || p.kind === "deposit" ? (p.open > 0 ? ", to be paid" : ", paid") : ""}
                      </span>
                    </span>
                  </span>
                  {currency && (
                    <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums">
                      <Money amount={p.total} currency={currency} />
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title={c.orderType === "pickup" ? "Pickup" : "Delivery"}>
        <dl className="space-y-3">
          <Fact label="Day">{c.deliveryDate ? `${dayText(c.deliveryDate)}${c.deliveryTimeSlot ? `, ${c.deliveryTimeSlot}` : ""}` : <NotSet />}</Fact>
          {c.orderType === "delivery" && <Fact label="Address">{[c.address, c.area, region].filter(Boolean).join(", ") || <NotSet />}</Fact>}
          {c.receiverName && (
            <Fact label="Receiver">
              {c.receiverName}, <span dir="ltr">{c.receiverPhone}</span>
            </Fact>
          )}
          {c.poNumber && <Fact label="Their order number">{c.poNumber}</Fact>}
          {c.note && <Fact label="Note">{c.note}</Fact>}
          <Fact label="Last day">{dayText(q.validUntil)}</Fact>
        </dl>
      </Section>
      {q.versions.length > 1 && (
        <Section title="Versions sent">
          <ul className="space-y-2 text-sm">
            {q.versions.map((v) => (
              <li key={v.version} className="flex justify-between gap-3">
                <span className="min-w-0 text-text-secondary dark:text-zinc-300">
                  {v.version}, {dayText(v.createdAt)}
                </span>
                <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums">
                  <Money amount={v.total} currency={v.currency} />
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
