"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronRight, ExternalLink, LoaderCircle, Minus, Plus, Printer, Search, Undo2 } from "lucide-react";
import AppLoading from "@/components/AppLoading";
import Money from "@/components/Money";
import { MAIN, PLAIN, SOFT, TITLE } from "@/components/phone/look";
import { CHOICE, FIELD, Row, RoundButton, chosen } from "@/components/pos/parts";
import { BranchSheet, PosNotReady, usePosStart, usePrintReceipt } from "@/components/pos/TillApp";
import { useToast } from "@/components/ui/Toast";
import { ApiError, pos } from "@/lib/api";
import { METHOD_LABEL, POS_METHODS, type PosRefunded, type PosSale, type PosSaleRow, type PosWay } from "@/lib/pos-types";
import { newKey, noAnswer } from "@/lib/till";
import { useDrawer } from "@/lib/useDrawer";

const when = (at: string) => new Date(at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const WAIT_MS = 300;

// Finished sales: find one, print its receipt again, give money back.
export default function SalesList() {
  const router = useRouter();
  const open = useSearchParams().get("sale");
  const { start, problem, outletId, choose, retry } = usePosStart();
  const [query, setQuery] = useState("");
  const [asked, setAsked] = useState({ q: "", page: 1 });
  const [got, setGot] = useState<{ q: string; outletId: number; page: number; sales: PosSaleRow[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setAsked((a) => (a.q === query.trim() ? a : { q: query.trim(), page: 1 })), WAIT_MS);
    return () => clearTimeout(t);
  }, [query]);
  useEffect(() => {
    if (!outletId) return;
    let live = true;
    pos
      .sales(outletId, asked.page, asked.q)
      .then((r) => {
        if (!live) return;
        setFailed(false);
        setGot((g) => ({ ...asked, outletId, more: r.more, sales: asked.page > 1 && g?.q === asked.q ? [...g.sales.filter((s) => !r.sales.some((n) => n.key === s.key)), ...r.sales] : r.sales }));
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [outletId, asked, turn]);

  if (problem) return <PosNotReady problem={problem} onRetry={retry} />;
  if (!start) return <AppLoading />;
  const show = (key: string | null) => (key ? router.push(`/pos/sales?sale=${key}`, { scroll: false }) : router.replace("/pos/sales", { scroll: false }));
  const list = got && got.outletId === outletId ? got : null;

  return (
    <div className="flex h-dvh flex-col bg-page dark:bg-zinc-950">
      <header className="flex min-h-16 shrink-0 items-center gap-1 border-b border-border bg-white px-2 pt-[env(safe-area-inset-top)] dark:border-white/10 dark:bg-zinc-900">
        <RoundButton label={open ? "Back to the sales" : "Back to the till"} icon={ArrowLeft} onClick={() => (open ? show(null) : router.push("/pos"))} className={open ? "" : ""} />
        <h1 className={`text-lg font-bold ${TITLE}`}>Finished sales</h1>
      </header>
      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1">
        <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${open ? "max-md:hidden" : ""} md:max-w-[26rem]`}>
          <div className="relative shrink-0 p-3 md:p-4">
            <Search className="pointer-events-none absolute start-7 top-1/2 size-5 -translate-y-1/2 text-text-muted md:start-8" aria-hidden="true" />
            <input type="search" aria-label="Find a sale" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Order number, name or phone" className={`${FIELD} ps-12`} />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6 md:px-4">
            {failed ? (
              <div className="space-y-3 py-10 text-center">
                <p className={`text-base ${SOFT}`}>The sales could not be loaded.</p>
                <button type="button" onClick={() => setTurn((t) => t + 1)} className={PLAIN}>
                  Try again
                </button>
              </div>
            ) : !list ? (
              <div className="space-y-2" role="status" aria-label="Loading sales">
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-[74px] animate-pulse rounded-[18px] bg-border-light motion-reduce:animate-none dark:bg-white/5" />
                ))}
              </div>
            ) : list.sales.length === 0 ? (
              <p className={`py-12 text-center text-base ${SOFT}`}>{list.q ? "No sale matches that." : "No sales yet."}</p>
            ) : (
              <ul className="overflow-hidden rounded-[18px] border border-border bg-white dark:border-white/10 dark:bg-zinc-900">
                {list.sales.map((s) => (
                  <li key={s.key} className="border-b border-border-light last:border-0 dark:border-white/5">
                    <button type="button" aria-current={open === s.key || undefined} onClick={() => show(s.key)} className={`flex min-h-[74px] w-full cursor-pointer items-center gap-3 px-4 py-2 text-start ${open === s.key ? "bg-accent-tint dark:bg-accent/20" : ""}`}>
                      <span className="min-w-0 flex-1">
                        <span className={`block text-base font-bold ${TITLE}`}>
                          #{s.number} <span className="font-medium">{s.customerName}</span>
                        </span>
                        <span className={`block truncate text-[15px] ${SOFT}`}>{[when(s.at), s.method && (METHOD_LABEL[s.method] ?? s.method), s.staff].filter(Boolean).join(", ")}</span>
                      </span>
                      <span className="shrink-0 text-end">
                        <span className={`block text-base font-bold tabular-nums ${TITLE}`}>
                          <Money amount={s.total} currency={s.currency} />
                        </span>
                        {Number(s.refunded) > 0 && <span className="block text-sm font-medium text-warning-text dark:text-amber-300">{Number(s.refunded) < Number(s.total) ? "Part refunded" : "Refunded"}</span>}
                      </span>
                      <ChevronRight className="size-5 shrink-0 text-text-faint" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {list?.more && !failed && (
              <button type="button" onClick={() => setAsked({ q: list.q, page: list.page + 1 })} className={`${PLAIN} mt-3`}>
                Show older sales
              </button>
            )}
          </div>
        </div>
        <div className={`min-h-0 min-w-0 flex-1 overflow-y-auto ${open ? "" : "max-md:hidden"}`}>
          {open && outletId ? <Sale key={open} saleKey={open} outletId={outletId} onChanged={() => setTurn((t) => t + 1)} /> : <p className={`px-6 py-24 text-center text-base ${SOFT}`}>Choose a sale to see it.</p>}
        </div>
      </div>
      {!outletId && <BranchSheet start={start} now={null} onPick={choose} onClose={() => router.push("/")} />}
    </div>
  );
}

function Sale({ saleKey, outletId, onChanged }: { saleKey: string; outletId: number; onChanged: () => void }) {
  const [sale, setSale] = useState<PosSale | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const [refunding, setRefunding] = useState(false);
  const [gave, setGave] = useState<(PosRefunded & { method: PosWay }) | null>(null);
  const given = useRef<HTMLDivElement>(null);
  // The button was at the bottom; what to give back is at the top.
  useEffect(() => {
    if (gave) given.current?.scrollIntoView({ block: "center" });
  }, [gave]);
  const { print, printing } = usePrintReceipt();
  useEffect(() => {
    let live = true;
    pos
      .sale(saleKey)
      .then((s) => live && setSale(s))
      .catch((err) => live && setFailed(err instanceof ApiError && err.status === 404 ? "This sale was not found." : "This sale could not be loaded."));
    return () => {
      live = false;
    };
  }, [saleKey, turn]);
  if (failed)
    return (
      <div className="space-y-3 px-6 py-16 text-center">
        <p className={`text-base ${SOFT}`}>{failed}</p>
        <button type="button" onClick={() => { setFailed(null); setTurn((t) => t + 1); }} className={PLAIN}>
          Try again
        </button>
      </div>
    );
  if (!sale) return <div className="m-4 h-96 animate-pulse rounded-[18px] bg-border-light motion-reduce:animate-none dark:bg-white/5" role="status" aria-label="Loading the sale" />;
  const { currency } = sale;
  const left = sale.lines.some((l) => l.returned < l.quantity);
  return (
    <div className="space-y-3 p-3 pb-8 md:p-4">
      {gave && (
        <div ref={given} role="status" className="rounded-[18px] bg-brand-ink p-5 text-center text-white">
          <p className="text-base text-white/75">{Number(gave.amount) === 0 ? "Nothing to give by hand" : gave.method === "cash" ? "Give back" : gave.method === "store_credit" ? "Added to store credit" : `Give back by ${METHOD_LABEL[gave.method].toLowerCase()}`}</p>
          <p className="mt-1 text-4xl font-extrabold tabular-nums text-brand-mint">
            <Money amount={gave.amount} currency={gave.currency} />
          </p>
          {gave.also.map((p) => (
            <p key={p.method} className="mt-2 text-base text-white">
              <Money amount={p.amount} currency={gave.currency} /> went back to the {METHOD_LABEL[p.method].toLowerCase()}
            </p>
          ))}
          <p className="mt-2 text-[15px] text-white/75">The refund is saved.</p>
        </div>
      )}
      <section className="rounded-[18px] border border-border bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
        <h2 className={`text-xl font-extrabold ${TITLE}`}>Order {sale.number}</h2>
        <p className={`text-[15px] ${SOFT}`}>{[when(sale.at), sale.shop.outlet, sale.staff].filter(Boolean).join(", ")}</p>
        {sale.customer && (
          <p className={`mt-1 text-base ${TITLE}`}>
            {sale.customer.name}, {sale.customer.phone}
          </p>
        )}
        <ul className="my-3 divide-y divide-border-light border-y border-border-light dark:divide-white/5 dark:border-white/5">
          {sale.lines.map((l) => (
            <li key={l.id} className="flex items-start gap-3 py-2.5 text-base">
              <span className={`w-7 shrink-0 tabular-nums font-bold ${TITLE} ${l.chosen ? "ms-7" : ""}`}>{l.quantity}</span>
              <span className="min-w-0 flex-1">
                <span className={`block ${l.chosen ? "" : "font-semibold"} ${TITLE}`}>{l.name}</span>
                {[l.variantLabel, l.note].filter(Boolean).map((t) => (
                  <span key={t} className={`block text-[15px] ${SOFT}`}>{t}</span>
                ))}
                {l.returned > 0 && <span className="block text-[15px] font-medium text-warning-text dark:text-amber-300">{l.returned} returned</span>}
              </span>
              <span className={`shrink-0 tabular-nums ${TITLE}`}>
                <Money amount={Number(l.unitPrice) * l.quantity} currency={currency} />
              </span>
            </li>
          ))}
        </ul>
        <div className="space-y-1">
          {sale.discount && Number(sale.discount.amount) > 0 && (
            <Row label={sale.discount.code ? `Code ${sale.discount.code}` : "Discount"}>
              -<Money amount={sale.discount.amount} currency={currency} />
            </Row>
          )}
          {Number(sale.tax) > 0 && (
            <Row label={sale.taxInclusive ? "Tax, in the price" : "Tax"}>
              <Money amount={sale.tax} currency={currency} />
            </Row>
          )}
          <Row label="Total" strong>
            <Money amount={sale.total} currency={currency} />
          </Row>
        </div>
        <div className="mt-3 space-y-1 border-t border-border-light pt-3 dark:border-white/5">
          {sale.payments.map((p) => (
            <Fragment key={p.key}>
              <Row label={`${METHOD_LABEL[p.method] ?? p.method}${p.reference ? `, ${p.reference}` : ""}`}>
                <Money amount={p.amount} currency={currency} />
              </Row>
              {p.rounding && (
                <Row label="Cash rounding">
                  {Number(p.rounding) < 0 && "-"}
                  <Money amount={Math.abs(Number(p.rounding))} currency={currency} />
                </Row>
              )}
            </Fragment>
          ))}
          {sale.refunds.map((r, i) => (
            <Row key={i} label={`Refunded, ${(METHOD_LABEL[r.method] ?? r.method).toLowerCase()}`}>
              -<Money amount={r.amount} currency={currency} />
            </Row>
          ))}
        </div>
      </section>
      {refunding ? (
        <Refund
          sale={sale}
          outletId={outletId}
          onClose={() => setRefunding(false)}
          onDone={(r) => {
            setGave(r);
            setRefunding(false);
            setTurn((t) => t + 1);
            onChanged();
          }}
        />
      ) : (
        <div className="space-y-2">
          <button type="button" disabled={printing} onClick={() => void print(sale.key)} className={MAIN}>
            <Printer className="size-5" aria-hidden="true" />
            Print the receipt
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={!sale.canRefund || !left} onClick={() => { setGave(null); setRefunding(true); }} className={PLAIN}>
              <Undo2 className="size-5" aria-hidden="true" />
              Refund
            </button>
            <Link href={`/orders/${sale.orderId}`} className={PLAIN}>
              <ExternalLink className="size-5" aria-hidden="true" />
              Open order
            </Link>
          </div>
          {!sale.canRefund && <p className={`text-center text-[15px] ${SOFT}`}>A manager can refund this sale.</p>}
        </div>
      )}
    </div>
  );
}

const REASONS = [
  ["changed_mind", "Changed mind"],
  ["damaged", "Damaged"],
  ["wrong_item", "Wrong item"],
  ["other", "Other"],
] as const;

/** What was chosen with an item comes back with it. It can still be changed by itself. */
export function takeBack(lines: Pick<PosSale["lines"][number], "id" | "quantity" | "returned" | "chosen">[], take: Record<number, number>, id: number, n: number) {
  const next = { ...take, [id]: n };
  const at = lines.findIndex((l) => l.id === id);
  if (lines[at].chosen) return next;
  for (const l of lines.slice(at + 1)) {
    if (!l.chosen) break;
    next[l.id] = Math.min(l.quantity - l.returned, (l.quantity / lines[at].quantity) * n);
  }
  return next;
}

function Refund({ sale, outletId, onClose, onDone }: { sale: PosSale; outletId: number; onClose: () => void; onDone: (r: PosRefunded & { method: PosWay }) => void }) {
  const [take, setTake] = useState<Record<number, number>>({});
  const [reason, setReason] = useState<string>("");
  // A gift card or store credit gets its own part back by itself; this is about the rest.
  const byBalance = sale.payments.filter((p) => p.method === "gift_card" || p.method === "store_credit");
  const paidBy = sale.payments.find((p) => !byBalance.includes(p))?.method as PosWay | undefined;
  const [method, setMethod] = useState<PosWay>(paidBy ?? "cash");
  const [restock, setRestock] = useState(true);
  const [busy, setBusy] = useState(false);
  // One key until there is an answer: pressing again never refunds twice.
  const [again, setAgain] = useState<Parameters<typeof pos.refund>[1] | null>(null);
  const toast = useToast();
  const { tills, shiftId } = useDrawer(outletId);
  const items = Object.entries(take)
    .filter(([, n]) => n > 0)
    .map(([id, quantity]) => ({ orderItemId: Number(id), quantity }));
  async function send() {
    setBusy(true);
    const data = again ?? { key: newKey(), shiftId: shiftId!, items, reason, method, restock };
    try {
      onDone({ ...(await pos.refund(sale.key, data)), method: data.method });
    } catch (err) {
      if (noAnswer(err)) {
        setAgain(data);
        toast("There was no answer. Press Check again before you give money back.", "error");
      } else {
        setAgain(null);
        toast((err as Error).message, "error");
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="Refund" className="space-y-4 rounded-[18px] border border-border bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
      <h3 className={`text-lg font-bold ${TITLE}`}>What comes back?</h3>
      <ul className="space-y-1">
        {sale.lines
          .filter((l) => l.returned < l.quantity)
          .map((l) => {
            const n = take[l.id] ?? 0;
            const most = l.quantity - l.returned;
            return (
              <li key={l.id} className="flex items-center gap-1">
                <span className={`min-w-0 flex-1 text-base ${l.chosen ? "ps-4" : "font-semibold"} ${TITLE}`}>
                  {l.name}
                  {l.variantLabel && <span className={`font-normal ${SOFT}`}> {l.variantLabel}</span>}
                </span>
                <RoundButton label={`One less ${l.name}`} icon={Minus} disabled={n === 0 || !!again} onClick={() => setTake(takeBack(sale.lines, take, l.id, n - 1))} tone="tint" />
                <span className={`w-14 text-center text-base font-bold tabular-nums ${TITLE}`}>
                  {n} of {most}
                </span>
                <RoundButton label={`One more ${l.name}`} icon={Plus} disabled={n === most || !!again} onClick={() => setTake(takeBack(sale.lines, take, l.id, n + 1))} tone="tint" />
              </li>
            );
          })}
      </ul>
      <div>
        <p className={`mb-2 text-[15px] font-semibold ${TITLE}`}>Why?</p>
        <div className="grid grid-cols-2 gap-2">
          {REASONS.map(([key, label]) => (
            <button key={key} type="button" disabled={!!again} aria-pressed={reason === key} onClick={() => setReason(key)} className={`${CHOICE} ${chosen(reason === key)}`}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div>
        {byBalance.length > 0 && <p className={`mb-3 text-base ${SOFT}`}>What was paid by {byBalance.map((p) => METHOD_LABEL[p.method].toLowerCase()).join(" and ")} goes back there by itself.</p>}
        <p className={`mb-2 text-[15px] font-semibold ${TITLE}`}>{byBalance.length > 0 ? "How do you give the rest back?" : "How do you give the money back?"}</p>
        <div className="grid grid-cols-2 gap-2">
          {[...POS_METHODS, ...(sale.canCredit ? (["store_credit"] as const) : [])].map((m) => (
            <button key={m} type="button" disabled={!!again} aria-pressed={method === m} onClick={() => setMethod(m)} className={`${CHOICE} ${chosen(method === m)}`}>
              {METHOD_LABEL[m]}
            </button>
          ))}
        </div>
        {method === "card_terminal" && <p className={`mt-2 text-[15px] ${SOFT}`}>Requital cannot refund the card. Do it on your card machine.</p>}
      </div>
      <label className={`flex min-h-12 cursor-pointer items-center gap-3 text-base ${TITLE}`}>
        <input type="checkbox" checked={restock} disabled={!!again} onChange={(e) => setRestock(e.target.checked)} className="size-6 accent-accent" />
        Put the items back in stock
      </label>
      {tills && !shiftId && (
        <p className="rounded-[14px] bg-warning-bg p-3 text-base text-warning-text dark:bg-amber-950 dark:text-amber-200">
          The till is closed.{" "}
          <Link href="/pos/till" className="font-semibold underline">
            Open it
          </Link>{" "}
          to give money back.
        </p>
      )}
      <button type="button" disabled={busy || (!again && (!items.length || !reason || !shiftId))} onClick={() => void send()} className={MAIN}>
        {busy && <LoaderCircle className="size-5 animate-spin" aria-hidden="true" />}
        {again ? "Check again" : "Refund"}
      </button>
      {!again && (
        <button type="button" disabled={busy} onClick={onClose} className={PLAIN}>
          Cancel
        </button>
      )}
    </section>
  );
}
