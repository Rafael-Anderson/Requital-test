"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Armchair, BellRing, ChefHat, ListPlus, Minus, PauseCircle, Percent, Plus, ShoppingBasket, SquarePen, Tag, Trash2, UserRound } from "lucide-react";
import Money from "@/components/Money";
import { SOFT, TITLE } from "@/components/phone/look";
import { Row } from "@/components/pos/parts";
import { CourseChips } from "@/components/pos/sheets";
import { tableNames } from "@/components/pos/table-sheets";
import { hasUnsent, unsent, type Bill } from "@/lib/till";
import { COURSES, type PosStart } from "@/lib/pos-types";

const LINK = "flex min-h-[52px] min-w-0 cursor-pointer items-center gap-2.5 rounded-[14px] px-3 text-start text-[15px] font-semibold transition-colors active:bg-border-light disabled:opacity-40 dark:active:bg-white/10";

export function DiscountRow({ bill, currency }: { bill: Pick<Bill, "discount">; currency: string }) {
  const d = bill.discount;
  if (!d) return null;
  return (
    <>
      <Row label={d.kind === "code" ? `Code ${d.code}` : `Discount${d.kind === "percent" ? ` ${Number(d.value)}%` : ""}`}>
        {Number(d.amount) > 0 ? <>-<Money amount={d.amount} currency={currency} /></> : <Money amount={0} currency={currency} />}
      </Row>
      {d.problem && <p className="text-sm font-medium text-warning-text dark:text-amber-300">{d.problem}</p>}
    </>
  );
}

export function ServiceRow({ bill, currency }: { bill: Pick<Bill, "service">; currency: string }) {
  if (!bill.service) return null;
  return (
    <Row label={`Service charge ${bill.service.percent}%`}>
      <Money amount={bill.service.amount} currency={currency} />
    </Row>
  );
}

// Where an item is: only shown when the shop has a kitchen screen.
function KitchenState({ line, chosen }: { line: Bill["lines"][number]; chosen: Bill["lines"] }) {
  const all = [line, ...chosen];
  const ready = all.reduce((n, l) => n + l.ready, 0);
  const [text, look] = all.some((l) => l.quantity > l.sent)
    ? [line.sent > 0 && line.quantity > line.sent ? `${line.quantity - line.sent} not sent yet` : "Not sent yet", "text-warning-text dark:text-amber-300"]
    : ready > 0
      ? ["Ready to bring", "text-accent-text dark:text-brand-mint"]
      : all.some((l) => l.served > 0)
        ? ["Brought", SOFT]
        : all.some((l) => l.later)
          ? ["Kitchen waits for your call", SOFT]
          : ["Sent", SOFT];
  return <span className={`block text-sm font-semibold ${look}`}>{text}</span>;
}

// The bill: what is on it, who it is for, and the one ink block with what there is to pay.
export default function BillPanel({
  bill,
  can,
  currency,
  offline,
  top,
  onChange,
  onNote,
  onCustomer,
  onDiscount,
  onCustom,
  onHold,
  onThrowAway,
  onPay,
  course,
  onCourse,
  onTable,
  onPrices,
  kitchen,
}: {
  bill: Bill;
  can: PosStart["can"];
  currency: string;
  offline: boolean;
  top?: ReactNode;
  onChange: (line: string, by: number) => void;
  onNote: (line: string) => void;
  onCustomer: () => void;
  onDiscount: () => void;
  onCustom: () => void;
  onHold: () => void;
  onThrowAway: () => void;
  onPay: () => void;
  // Restaurants: which course the next items belong to.
  course?: number | null;
  onCourse?: (id: number | null) => void;
  onTable: () => void;
  // Only when there is a list this person may choose.
  onPrices?: () => void;
  // Shops with a kitchen screen.
  kitchen?: { busy: boolean; onSend: () => void; onCall: (course: number) => void };
}) {
  const main = bill.lines.filter((l) => !l.parent);
  const chosenFor = (key: string) => bill.lines.filter((l) => l.parent === key);
  const last = main.at(-1)?.key ?? null;
  const [picked, setPicked] = useState<{ line: string | null; last: string | null }>({ line: null, last: null });
  // The newest item is open for a change until somebody taps another one.
  const openLine = picked.last === last ? picked.line : last;
  const list = useRef<HTMLUListElement>(null);
  const count = main.length;
  const before = useRef(count);
  useEffect(() => {
    if (count > before.current) list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
    before.current = count;
  }, [count]);
  const locked = bill.payments.length > 0 || bill.status !== "open";
  const saved = Number(bill.priceList?.saved ?? 0);
  const units = main.reduce((n, l) => n + l.quantity, 0);
  const parts = COURSES.map((c) => ({ ...c, lines: main.filter((l) => (l.course ?? null) === c.id) })).filter((c) => c.lines.length);
  const titled = parts.some((c) => c.id !== null);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {top}
      {bill.atTable && (
        <button type="button" onClick={onTable} className={`${LINK} mx-2 mt-2 bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-brand-mint`} data-testid="table-actions">
          <Armchair className="size-5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">
            {tableNames(bill)}
            {!!bill.guests && `, ${bill.guests} ${bill.guests === 1 ? "guest" : "guests"}`}
          </span>
          <ChevronRight className="size-5 shrink-0" aria-hidden="true" />
        </button>
      )}
      {((can.customers && !bill.atTable) || onPrices || bill.priceList) && (
        <div className="mx-2 mt-2 flex gap-1.5">
          {can.customers && !bill.atTable && (
            <button type="button" onClick={onCustomer} disabled={locked} className={`${LINK} flex-1`}>
              <UserRound className="size-5 shrink-0 text-text-muted" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">
                {bill.customer ? <span className={TITLE}>{bill.customer.name}</span> : <span className={SOFT}>Add a customer</span>}
              </span>
              {!onPrices && !bill.priceList && <ChevronRight className="size-5 shrink-0 text-text-faint" aria-hidden="true" />}
            </button>
          )}
          {(onPrices || bill.priceList) && (
            <button
              type="button"
              onClick={onPrices}
              disabled={locked || !onPrices}
              aria-label={`Prices: ${bill.priceList?.name ?? "Normal"}`}
              data-testid="till-prices"
              className={`${LINK} ${bill.atTable || !can.customers ? "flex-1" : "max-w-[50%] shrink-0"} ${bill.priceList ? "bg-accent-tint text-accent-text disabled:opacity-100 dark:bg-accent/20 dark:text-brand-mint" : ""}`}
            >
              <Tag className={`size-5 shrink-0 ${bill.priceList ? "" : "text-text-muted"}`} aria-hidden="true" />
              <span className="min-w-0 truncate">{bill.priceList ? bill.priceList.name : <span className={SOFT}>Prices</span>}</span>
            </button>
          )}
        </div>
      )}
      {onCourse && !locked && (
        <div className="px-2 pb-2 pt-2">
          <CourseChips value={course ?? null} onChange={onCourse} />
        </div>
      )}
      <div className="mx-4 border-t border-border dark:border-white/10" />

      {count === 0 ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
          <ShoppingBasket className="size-11 text-text-faint" strokeWidth={1.4} aria-hidden="true" />
          <p className={`text-base ${SOFT}`}>{onCourse ? "Choose the course above, then tap what they order." : "Tap a product or scan its barcode to start."}</p>
        </div>
      ) : (
        <ul ref={list} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-1" aria-label="On the bill">
          {parts.map((part) => [
            titled ? (
              <li key={`c${part.id}`} className={`px-2.5 pb-1 pt-3 text-sm font-bold ${SOFT}`}>
                <span className="flex min-h-8 items-center justify-between gap-2">
                  {part.name}
                  {kitchen && part.id !== null && part.lines.some((l) => l.later || chosenFor(l.key).some((c) => c.later)) && (
                    <button type="button" disabled={kitchen.busy || offline} onClick={() => kitchen.onCall(part.id!)} className="-my-1 flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-tint px-3 text-[15px] font-bold text-accent-text disabled:opacity-50 dark:bg-accent/25 dark:text-brand-mint">
                      <BellRing className="size-[18px]" aria-hidden="true" />
                      Call {part.name.toLowerCase()}
                    </button>
                  )}
                </span>
              </li>
            ) : null,
            ...part.lines.map((l) => {
            const open = !locked && openLine === l.key;
            return (
              <li key={l.key} className={`rounded-[14px] ${open ? "bg-page dark:bg-white/5" : ""}`}>
                <button type="button" aria-expanded={open} disabled={locked} onClick={() => setPicked({ line: open ? null : l.key, last })} className="flex min-h-[56px] w-full cursor-pointer items-start gap-3 px-2.5 py-2.5 text-start disabled:cursor-default">
                  <span className={`flex h-7 min-w-7 shrink-0 items-center justify-center rounded-lg px-1.5 text-[15px] font-bold tabular-nums ${l.quantity > 1 ? "bg-accent text-white" : "bg-border-light text-text-secondary dark:bg-white/10 dark:text-zinc-200"}`}>{l.quantity}</span>
                  <span className="min-w-0 flex-1">
                    <span className={`block text-base font-semibold leading-7 ${TITLE}`}>{l.name}</span>
                    {l.variantLabel && <span className={`block text-[15px] ${SOFT}`}>{l.variantLabel}</span>}
                    {chosenFor(l.key).map((c) => (
                      <span key={c.key} className={`flex justify-between gap-2 text-[15px] ${SOFT}`}>
                        <span className="min-w-0">
                          {c.quantity > 1 && `${c.quantity} x `}
                          {c.name}
                          {c.variantLabel && `, ${c.variantLabel}`}
                        </span>
                        {Number(c.unitPrice) > 0 && (
                          <span className="shrink-0 tabular-nums">
                            +<Money amount={c.lineTotal} currency={currency} />
                          </span>
                        )}
                      </span>
                    ))}
                    {l.note && <span className="block text-[15px] font-medium text-accent-text dark:text-brand-mint">{l.note}</span>}
                    {kitchen && <KitchenState line={l} chosen={chosenFor(l.key)} />}
                    {l.quantity > 1 && (
                      <span className={`block text-sm tabular-nums ${SOFT}`}>
                        <Money amount={l.unitPrice} currency={currency} /> each
                      </span>
                    )}
                    {bill.priceList && Number(l.today ?? 0) > Number(l.unitPrice) && !l.parent && !l.custom && (
                      <s className={`block text-sm tabular-nums ${SOFT}`}>
                        <Money amount={Number(l.today) * l.quantity} currency={currency} />
                      </s>
                    )}
                  </span>
                  <span className={`shrink-0 text-base font-semibold leading-7 tabular-nums ${TITLE}`}>
                    <Money amount={l.lineTotal} currency={currency} />
                  </span>
                </button>
                {open && (
                  <div className="flex items-center gap-1.5 px-2 pb-2.5">
                    <button type="button" aria-label={l.quantity === 1 ? `Remove ${l.name}` : `One less ${l.name}`} onClick={() => onChange(l.key, -1)} className="flex h-12 flex-1 cursor-pointer items-center justify-center rounded-xl border border-border bg-white transition-transform active:scale-95 dark:border-white/15 dark:bg-zinc-900">
                      {l.quantity === 1 ? <Trash2 className="size-5 text-danger-text dark:text-red-400" aria-hidden="true" /> : <Minus className="size-5" aria-hidden="true" />}
                    </button>
                    <button type="button" aria-label={`One more ${l.name}`} onClick={() => onChange(l.key, 1)} className="flex h-12 flex-1 cursor-pointer items-center justify-center rounded-xl border border-border bg-white transition-transform active:scale-95 dark:border-white/15 dark:bg-zinc-900">
                      <Plus className="size-5" aria-hidden="true" />
                    </button>
                    <button type="button" onClick={() => onNote(l.key)} className="flex h-12 flex-[1.4] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-border bg-white text-[15px] font-semibold transition-transform active:scale-95 dark:border-white/15 dark:bg-zinc-900">
                      <SquarePen className="size-[18px]" aria-hidden="true" />
                      {onCourse ? "Note, course" : "Note"}
                    </button>
                  </div>
                )}
              </li>
            );
          }),
          ])}
        </ul>
      )}

      {!locked && (
        <div className="grid grid-cols-3 gap-1 px-2 pt-1">
          <button type="button" onClick={onDiscount} disabled={!count || !can.discount} className={`${LINK} flex-col justify-center gap-0.5 px-1 py-2 text-center text-sm`}>
            <Percent className="size-5" aria-hidden="true" />
            Discount
          </button>
          <button type="button" onClick={onHold} disabled={!count && !bill.atTable} className={`${LINK} flex-col justify-center gap-0.5 px-1 py-2 text-center text-sm`}>
            <PauseCircle className="size-5" aria-hidden="true" />
            {bill.atTable ? "Tables" : "Hold"}
          </button>
          {can.customItems && (!count || bill.atTable) ? (
            <button type="button" onClick={onCustom} className={`${LINK} flex-col justify-center gap-0.5 px-1 py-2 text-center text-sm`}>
              <ListPlus className="size-5" aria-hidden="true" />
              Other item
            </button>
          ) : (
            <button type="button" onClick={onThrowAway} disabled={!count} className={`${LINK} flex-col justify-center gap-0.5 px-1 py-2 text-center text-sm`}>
              <Trash2 className="size-5" aria-hidden="true" />
              Clear
            </button>
          )}
        </div>
      )}
      {can.customItems && !locked && count > 0 && !bill.atTable && (
        <button type="button" onClick={onCustom} className={`${LINK} mx-2 min-h-11 justify-center text-accent-text dark:text-brand-mint`}>
          <ListPlus className="size-5" aria-hidden="true" />
          Add something else
        </button>
      )}

      {kitchen && hasUnsent(bill) && bill.status === "open" && (
        <div className="px-2 pt-1">
          <button type="button" disabled={kitchen.busy || offline} onClick={kitchen.onSend} data-testid="till-send" className="flex min-h-[54px] w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] border-2 border-accent bg-white px-4 text-lg font-bold text-accent-text transition-transform active:scale-[0.985] disabled:opacity-50 dark:border-brand-mint dark:bg-zinc-900 dark:text-brand-mint">
            <ChefHat className="size-6" aria-hidden="true" />
            {offline ? "Send when the internet is back" : `Send to the kitchen${unsent(bill) ? `, ${unsent(bill)}` : ""}`}
          </button>
        </div>
      )}
      <div className="m-2 rounded-[18px] bg-brand-ink p-3 text-white dark:border dark:border-white/10 dark:bg-black">
        {count > 0 && (saved > 0 || bill.discount || bill.service || bill.tax > 0 || bill.paid > 0) && (
          <div className="mb-2 space-y-1 px-1 [&_*]:text-white/75">
            {saved > 0 && (
              <Row label={`Saved with ${bill.priceList!.name}`}>
                <Money amount={saved} currency={currency} />
              </Row>
            )}
            {bill.discount && (
              <Row label="Before discount">
                <Money amount={bill.subtotal} currency={currency} />
              </Row>
            )}
            <DiscountRow bill={bill} currency={currency} />
            <ServiceRow bill={bill} currency={currency} />
            {bill.tax > 0 && !bill.pending && (
              <Row label="Tax">
                <Money amount={bill.tax} currency={currency} />
              </Row>
            )}
            {bill.paid > 0 && (
              <Row label="Already paid">
                <Money amount={bill.paid} currency={currency} />
              </Row>
            )}
          </div>
        )}
        <button
          type="button"
          onClick={onPay}
          disabled={!count || offline || !can.pay}
          data-testid="till-pay"
          className="flex min-h-[62px] w-full cursor-pointer items-center justify-between gap-3 rounded-[14px] bg-accent px-4 text-start text-white transition-[background-color,transform] active:scale-[0.985] active:bg-accent-hover disabled:cursor-default disabled:bg-white/15"
        >
          <span>
            <span className="block text-xl font-bold leading-6">{!can.pay ? "Paid at the till" : offline ? "Waiting for internet" : bill.status === "closing" ? "Finish" : "Pay"}</span>
            {count > 0 && (
              <span className="block text-sm text-white/80">
                {units} {units === 1 ? "item" : "items"}
              </span>
            )}
          </span>
          <span className={`text-2xl font-extrabold tabular-nums tracking-[-0.01em] transition-opacity ${bill.pending ? "opacity-70" : ""}`}>
            <Money amount={bill.paid > 0 ? bill.due : bill.total} currency={currency} />
          </span>
        </button>
      </div>
    </div>
  );
}
