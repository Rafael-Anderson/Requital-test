"use client";

import { Fragment, type ReactNode, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Ban, Check, Pencil, Printer, Send } from "lucide-react";
import { buying, countText, dayText, lineAmount, openPaper, paperUrl, plural, quantityText, sumMoney, type PriceAnswer, type PriceRequest } from "@/lib/buying";
import { useAct, useLoad } from "@/lib/useBuying";
import { confirmDialog } from "@/lib/dialogs";
import { formatMoney } from "@/lib/money";
import { SUPPLIER_CURRENCIES } from "@/lib/types";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import { CardRowMenu } from "@/components/ui/CardList";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Select from "@/components/ui/Select";
import { TableSkeleton } from "@/components/ui/Skeleton";
import ActionBar from "@/components/phone/ActionBar";
import Money from "@/components/Money";
import Frame from "@/components/buying/Frame";
import { FormModal } from "@/components/buying/OrderModals";
import SendPaperModal from "@/components/buying/SendPaperModal";
import { Chip, NAME_LINK, RequestChip, HEADING, LINK, Rate, Section, smallText, type Tone } from "@/components/buying/parts";

const ANSWER: Record<PriceAnswer["status"], { label: string; tone: Tone }> = {
  asked: { label: "Asked", tone: "warn" },
  answered: { label: "Answered", tone: "good" },
  declined: { label: "Cannot deliver", tone: "quiet" },
  chosen: { label: "Chosen", tone: "good" },
  closed: { label: "Not chosen", tone: "quiet" },
};

export default function RequestPage() {
  const id = Number(useParams<{ id: string }>().id);
  const router = useRouter();
  const { data: r, error, reload, setData } = useLoad(() => buying.request(id), String(id));
  const { act } = useAct();
  const [sending, setSending] = useState<PriceAnswer | null>(null);
  const [answering, setAnswering] = useState<PriceAnswer | null>(null);
  const [ordering, setOrdering] = useState(false);
  const [picked, setPicked] = useState<Record<number, number>>({});

  if (!r)
    return (
      <Frame title="Price request" back="/buying/requests">
        {error ? <LoadFailed what="this price request" onRetry={reload} /> : <TableSkeleton rows={5} cols={4} />}
      </Frame>
    );

  const live = r.status === "draft" || r.status === "sent";
  const answers = r.answers.filter((a) => a.prices.length > 0);
  const canChoose = r.status === "sent" && answers.length > 0;
  // What is ticked: the person's own choice, else the lowest price, else the only answer.
  const pick = (lineId: number): number | null => {
    const mine = picked[lineId];
    if (mine) return mine;
    const best = r.best.find((b) => b.lineId === lineId)?.supplierId;
    if (best) return best;
    const having = answers.filter((a) => a.prices.some((p) => p.lineId === lineId));
    return having.length === 1 ? having[0].supplierId : null;
  };
  const choices = r.lines.flatMap((l) => {
    const supplierId = pick(l.id);
    return supplierId ? [{ lineId: l.id, supplierId }] : [];
  });
  const choose = (lineId: number, supplierId: number) => setPicked((p) => ({ ...p, [lineId]: supplierId }));

  async function cancel() {
    if (!(await confirmDialog({ message: `Cancel ${r!.number}? The suppliers are not told by Requital.`, confirmLabel: "Cancel request", cancelLabel: "Keep it", destructive: true }))) return;
    const now = await act(() => buying.cancelRequest(id), "Price request cancelled");
    if (now) setData(now);
  }

  const main = canChoose ? (
    <Button variant="primary" disabled={!choices.length} onClick={() => setOrdering(true)}>
      Order from the chosen
    </Button>
  ) : null;

  return (
    <Frame
      title={r.number}
      back="/buying/requests"
      under={
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
          <RequestChip r={{ status: r.status, answerBy: r.answerBy, asked: r.answers.length, answered: r.answers.filter((a) => a.status !== "asked").length }} />
          {r.answerBy && <span className={r.late ? "font-semibold text-warning-text dark:text-amber-300" : "text-text-muted dark:text-zinc-400"}>{r.late ? `Answers were due ${dayText(r.answerBy)}` : `Answer by ${dayText(r.answerBy)}`}</span>}
        </div>
      }
      actions={
        live ? (
          <CardRowMenu
            label="More actions"
            items={[
              ...(r.status === "draft" ? [{ label: "Change request", icon: <Pencil className="size-3.5" />, onClick: () => router.push(`/buying/requests/${id}/edit`) }] : []),
              { label: "Cancel request", icon: <Ban className="size-3.5" />, onClick: () => void cancel(), danger: true },
            ]}
          />
        ) : undefined
      }
    >
      <div className="space-y-5">
        {r.orders.length > 0 && (
          <Section title={r.orders.length === 1 ? "The order" : "The orders"}>
            <ul className="space-y-1">
              {r.orders.map((o) => (
                <li key={o.id} className="flex min-h-9 items-center gap-2 text-sm max-md:min-h-11">
                  <Link href={`/buying/orders/${o.id}`} className={LINK}>
                    {o.poNumber}
                  </Link>
                  <span className="text-text-muted dark:text-zinc-400">{r.answers.find((a) => a.supplierId === o.supplierId)?.supplierName}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}

        <Section title="Suppliers">
          <ul className="divide-y divide-border-light dark:divide-white/10">
            {r.answers.map((a) => (
              <li key={a.supplierId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/buying/suppliers/${a.supplierId}`} className={NAME_LINK}>
                      {a.supplierName}
                    </Link>
                    {a.status === "asked" && !a.sentAt ? <Chip tone="quiet">Not sent</Chip> : <Chip tone={ANSWER[a.status].tone}>{ANSWER[a.status].label}</Chip>}
                  </div>
                  <p className="mt-0.5 text-text-muted dark:text-zinc-400">
                    {a.sentAt ? `Sent ${dayText(a.sentAt)}${a.sentHow === "print" ? " on paper" : " by email"}` : "Send the request, or type the answer you already have."}
                    {a.note ? `. "${a.note}"` : ""}
                  </p>
                </div>
                {live && (
                  <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>button]:min-h-11 max-sm:[&>button]:flex-1">
                    <Button onClick={() => setSending(a)} variant={a.sentAt ? "secondary" : "primary"}>
                      <Send className="size-4" />
                      {a.sentAt ? "Send again" : "Send"}
                    </Button>
                    <Button onClick={() => setAnswering(a)} variant={a.sentAt && a.status === "asked" ? "primary" : "secondary"}>
                      {a.status === "asked" ? "Type the answer" : "Change answer"}
                    </Button>
                    <Button className="max-sm:!flex-none" aria-label={`Open the PDF for ${a.supplierName}`} onClick={() => void act(() => openPaper(paperUrl.request(id, a.supplierId), `${r.number}.pdf`))}>
                      <Printer className="size-4" />
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Section>

        <Card>
          <h2 className={`mb-1 ${HEADING}`}>{answers.length > 1 ? "Compare" : "Items"}</h2>
          <p className={`mb-4 ${smallText}`}>
            {answers.length === 0
              ? "Prices show here as soon as the first answer is typed in."
              : canChoose
                ? r.best.some((b) => b.supplierId)
                  ? "The lowest price of each item is chosen for you. Tap another one to change it."
                  : "Tap the price to order each item from that supplier."
                : "What each supplier answered."}
          </p>
          {answers.length === 0 ? (
            <ul className="divide-y divide-border-light text-sm dark:divide-white/10">
              {r.lines.map((l) => (
                <li key={l.id} className="flex justify-between gap-4 py-2">
                  <span className="font-semibold text-text-primary dark:text-zinc-100">{l.description}</span>
                  <span className="text-end">{quantityText(l.quantity, l.unitName, l.unitFactor, l.stockUnit)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Compare r={r} answers={answers} pick={pick} choose={canChoose ? choose : null} />
          )}
          {main && <div className="mt-5 flex justify-end max-md:hidden">{main}</div>}
        </Card>
        {r.note && (
          <Section title="Message to the suppliers">
            <p className="whitespace-pre-line text-sm">{r.note}</p>
          </Section>
        )}
      </div>

      <ActionBar on={!!main} desktop="hidden">
        {main}
      </ActionBar>

      {sending && (
        <SendPaperModal
          title={`Ask ${sending.supplierName}`}
          supplier={sending.supplierName}
          email={sending.email}
          pdf={paperUrl.request(id, sending.supplierId)}
          pdfName={`${r.number}.pdf`}
          onClose={() => setSending(null)}
          onSend={async (d) => setData(await buying.sendRequest(id, sending.supplierId, d))}
        />
      )}
      {answering && <AnswerModal r={r} answer={answering} onClose={() => setAnswering(null)} onDone={setData} />}
      {ordering && (
        <ChooseModal
          r={r}
          choices={choices}
          onClose={() => setOrdering(false)}
          onDone={(now) => {
            setData(now);
            if (now.orders.length === 1) router.push(`/buying/orders/${now.orders[0].id}`);
          }}
        />
      )}
    </Frame>
  );
}

const priceOf = (a: PriceAnswer, lineId: number) => a.prices.find((p) => p.lineId === lineId);

function Compare({ r, answers, pick, choose }: { r: PriceRequest; answers: PriceAnswer[]; pick: (lineId: number) => number | null; choose: ((lineId: number, supplierId: number) => void) | null }) {
  const cell = (lineId: number, a: PriceAnswer, wide: boolean) => {
    const p = priceOf(a, lineId);
    if (!p) return <span className="px-3 py-2 text-sm text-text-muted dark:text-zinc-400">No price</span>;
    const on = choose !== null && pick(lineId) === a.supplierId;
    const best = r.best.find((b) => b.lineId === lineId)?.supplierId === a.supplierId && answers.length > 1;
    const inside = (
      <>
        <span className={`flex size-5 shrink-0 items-center justify-center rounded-full ${choose ? "" : "hidden"} ${on ? "bg-accent text-white" : "border-2 border-border dark:border-white/20"}`}>{on && <Check className="size-3.5" aria-hidden="true" />}</span>
        <span className="min-w-0 flex-1 text-start">
          {!wide && <span className="block truncate font-semibold text-text-primary dark:text-zinc-100">{a.supplierName}</span>}
          <span className="block text-text-secondary dark:text-zinc-300">
            <Rate amount={p.price} currency={a.currency!} />
            {Number(p.discountPercent) > 0 && ` less ${Number(p.discountPercent)}%`}
          </span>
          {best && <span className="block text-xs font-semibold text-accent-text dark:text-brand-mint">Lowest price</span>}
        </span>
        <span className="shrink-0 font-bold tabular-nums text-text-primary dark:text-zinc-100">
          <Money amount={p.total} currency={a.currency!} />
        </span>
      </>
    );
    const look = `flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-sm ${on ? "border-accent bg-accent-tint dark:bg-accent/20" : "border-border dark:border-white/10"}`;
    return choose ? (
      <button type="button" role="radio" aria-checked={on} onClick={() => choose(lineId, a.supplierId)} className={`${look} min-h-11 cursor-pointer transition-colors hover:border-accent`}>
        {inside}
      </button>
    ) : (
      <span className={look}>{inside}</span>
    );
  };
  const facts = (a: PriceAnswer): [string, ReactNode][] => [
    ["Delivery", a.leadTimeDays === null ? "Not said" : plural(a.leadTimeDays, "day")],
    ["Freight", a.freight === null ? "Not said" : <Money key="f" amount={a.freight} currency={a.currency} />],
    ["Total", a.total ? <Fragment key="t"><Money amount={a.total} currency={a.currency} />{a.complete ? "" : " (not all items)"}</Fragment> : "Not known"],
  ];
  return (
    <>
      <div className="space-y-5 md:hidden">
        {r.lines.map((l) => (
          <div key={l.id} role="radiogroup" aria-label={l.description}>
            <p className="mb-2 text-sm">
              <span className="font-semibold text-text-primary dark:text-zinc-100">{l.description}</span> <span className="text-text-muted dark:text-zinc-400">{quantityText(l.quantity, l.unitName, l.unitFactor, l.stockUnit)}</span>
            </p>
            <div className="space-y-2">
              {answers.map((a) => (
                <Fragment key={a.supplierId}>{cell(l.id, a, false)}</Fragment>
              ))}
            </div>
          </div>
        ))}
        <div className="space-y-3 border-t border-border pt-4 dark:border-white/10">
          {answers.map((a) => (
            <div key={a.supplierId} className="text-sm">
              <p className="font-semibold text-text-primary dark:text-zinc-100">{a.supplierName}</p>
              <dl className="mt-0.5 space-y-0.5">
                {facts(a).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3">
                    <dt className="text-text-muted dark:text-zinc-400">{k}</dt>
                    <dd className={k === "Total" ? "font-bold" : ""}>{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </div>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-separate border-spacing-x-2 border-spacing-y-2 text-sm">
          <thead>
            <tr>
              <th className="min-w-40 text-start text-[13px] font-medium text-text-secondary dark:text-zinc-400">Item</th>
              {answers.map((a) => (
                <th key={a.supplierId} className="min-w-48 px-1 text-start font-bold text-text-primary dark:text-zinc-100">
                  {a.supplierName}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.lines.map((l) => (
              <tr key={l.id} role="radiogroup" aria-label={l.description}>
                <th scope="row" className="pe-2 text-start align-middle font-semibold text-text-primary dark:text-zinc-100">
                  {l.description}
                  <span className="block text-[13px] font-normal text-text-muted dark:text-zinc-400">{quantityText(l.quantity, l.unitName, l.unitFactor, l.stockUnit)}</span>
                </th>
                {answers.map((a) => (
                  <td key={a.supplierId} className="align-middle">
                    {cell(l.id, a, true)}
                  </td>
                ))}
              </tr>
            ))}
            {[0, 1, 2].map((i) => (
              <tr key={i}>
                <th scope="row" className="text-start font-medium text-text-secondary dark:text-zinc-400">
                  {facts(answers[0])[i][0]}
                </th>
                {answers.map((a) => (
                  <td key={a.supplierId} className={`px-3 text-end tabular-nums ${i === 2 ? "font-bold text-text-primary dark:text-zinc-100" : "text-text-secondary dark:text-zinc-300"}`}>
                    {facts(a)[i][1]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function AnswerModal({ r, answer, onClose, onDone }: { r: PriceRequest; answer: PriceAnswer; onClose: () => void; onDone: (r: PriceRequest) => void }) {
  const [declined, setDeclined] = useState(answer.status === "declined");
  const [currency, setCurrency] = useState(answer.currency ?? answer.usualCurrency ?? "");
  const [lead, setLead] = useState(answer.leadTimeDays === null ? "" : String(answer.leadTimeDays));
  const [freight, setFreight] = useState(answer.freight === null ? "" : String(Number(answer.freight)));
  const [note, setNote] = useState(answer.note ?? "");
  const [prices, setPrices] = useState<Record<number, { price: string; discount: string }>>(() =>
    Object.fromEntries(r.lines.map((l) => [l.id, { price: priceOf(answer, l.id) ? String(Number(priceOf(answer, l.id)!.price)) : "", discount: Number(priceOf(answer, l.id)?.discountPercent) ? String(Number(priceOf(answer, l.id)!.discountPercent)) : "" }])),
  );
  const patch = (id: number, change: Partial<{ price: string; discount: string }>) => setPrices((p) => ({ ...p, [id]: { ...p[id], ...change } }));
  const known = r.lines.filter((l) => prices[l.id].price.trim() !== "" && Number.isFinite(Number(prices[l.id].price)));
  const total = currency ? sumMoney([...known.map((l) => lineAmount(l.quantity, Number(prices[l.id].price), Number(prices[l.id].discount) || 0, currency)), Number(freight) || 0], currency) : null;
  return (
    <FormModal
      title={`Answer of ${answer.supplierName}`}
      save="Save answer"
      done="Answer saved"
      onClose={onClose}
      onDone={() => {}}
      submit={async () => {
        if (declined) return void onDone(await buying.answer(r.id, answer.supplierId, { declined: true, note: note.trim() || null, prices: [] }));
        if (!currency) return "Choose the currency of the prices.";
        if (!known.length) return "Type at least one price.";
        const list = known.map((l) => ({ lineId: l.id, price: Number(prices[l.id].price), ...(prices[l.id].discount.trim() ? { discountPercent: Number(prices[l.id].discount) } : {}) }));
        if (list.some((p) => p.price < 0)) return "A price cannot be below zero.";
        onDone(
          await buying.answer(r.id, answer.supplierId, {
            declined: false,
            currency,
            leadTimeDays: lead.trim() ? Number(lead) : null,
            freight: freight.trim() ? Number(freight) : null,
            note: note.trim() || null,
            prices: list,
          }),
        );
      }}
    >
      <SegmentedToggle
        value={declined ? "no" : "yes"}
        onChange={(v) => setDeclined(v === "no")}
        options={[
          { value: "yes", label: "Gave prices" },
          { value: "no", label: "Cannot deliver" },
        ]}
      />
      {!declined && (
        <>
          <div className="space-y-3">
            {r.lines.map((l) => (
              <div key={l.id}>
                <p className="mb-1.5 text-sm font-semibold text-text-primary dark:text-zinc-100">
                  {l.description} <span className="font-normal text-text-muted dark:text-zinc-400">{quantityText(l.quantity, l.unitName, l.unitFactor, l.stockUnit)}</span>
                </p>
                <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
                  <Input label={`Price for one ${l.unitName ?? l.stockUnit ?? "piece"}`} type="number" min={0} step="any" value={prices[l.id].price} onChange={(e) => patch(l.id, { price: e.target.value })} />
                  <Input label="Discount %" type="number" min={0} max={100} step="any" value={prices[l.id].discount} onChange={(e) => patch(l.id, { discount: e.target.value })} />
                </div>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Select label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              <option value="">Choose</option>
              {SUPPLIER_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            <Input label="Delivery days" type="number" min={0} step={1} value={lead} onChange={(e) => setLead(e.target.value)} />
            <Input label="Freight" type="number" min={0} step="any" value={freight} onChange={(e) => setFreight(e.target.value)} />
          </div>
          {total !== null && known.length > 0 && (
            <p className="text-end text-sm font-bold">
              {known.length < r.lines.length ? `${countText(known.length)} of ${plural(r.lines.length, "item")}: ` : "Total: "}
              <Money amount={total} currency={currency} />
            </p>
          )}
        </>
      )}
      <Input label="Note (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
    </FormModal>
  );
}

function ChooseModal({ r, choices, onClose, onDone }: { r: PriceRequest; choices: { lineId: number; supplierId: number }[]; onClose: () => void; onDone: (r: PriceRequest) => void }) {
  const [closeOthers, setCloseOthers] = useState(true);
  const [keepPrices, setKeepPrices] = useState(true);
  const chosen = r.answers.filter((a) => choices.some((c) => c.supplierId === a.supplierId));
  const others = r.answers.filter((a) => !chosen.includes(a) && a.status !== "declined");
  const without = r.lines.length - choices.length;
  return (
    <FormModal
      title={chosen.length === 1 ? "Make the order" : `Make ${chosen.length} orders`}
      save={chosen.length === 1 ? "Make order" : "Make orders"}
      done={chosen.length === 1 ? "Order made. Nothing is sent yet." : `${chosen.length} orders made. Nothing is sent yet.`}
      onClose={onClose}
      onDone={() => {}}
      submit={async () => onDone(await buying.choose(r.id, { choices, closeOthers, keepPrices }))}
    >
      <ul className="space-y-2">
        {chosen.map((a) => {
          const lines = choices.filter((c) => c.supplierId === a.supplierId);
          return (
            <li key={a.supplierId} className="flex justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className="block truncate font-semibold text-text-primary dark:text-zinc-100">{a.supplierName}</span>
                <span className="text-text-muted dark:text-zinc-400">{plural(lines.length, "item")}</span>
              </span>
              <span className="font-bold"><Money amount={sumMoney(lines.map((l) => Number(priceOf(a, l.lineId)!.total)), a.currency!)} currency={a.currency!} /></span>
            </li>
          );
        })}
      </ul>
      {without > 0 && <p className="text-sm font-medium text-warning-text dark:text-amber-300">{plural(without, "item")} without a choice will not be ordered.</p>}
      <div className="space-y-1">
        {others.length > 0 && <Tick checked={closeOthers} onChange={setCloseOthers} label={`Close the request for ${others.map((o) => o.supplierName).join(", ")}`} />}
        <Tick checked={keepPrices} onChange={setKeepPrices} label="Keep these prices in the supplier's price list" />
      </div>
    </FormModal>
  );
}

function Tick({ checked, onChange, label }: { checked: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm max-md:min-h-11">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 shrink-0 accent-accent" />
      {label}
    </label>
  );
}
