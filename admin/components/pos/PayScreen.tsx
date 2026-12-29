"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Banknote, CircleCheck, CreditCard, Ellipsis, Gift, Landmark, LoaderCircle, Split, Wallet, X, type LucideIcon } from "lucide-react";
import Money from "@/components/Money";
import { MAIN, PLAIN, SOFT, TITLE } from "@/components/phone/look";
import { CHOICE, FIELD, Keypad, Row, RoundButton, chosen, typedNumber } from "@/components/pos/parts";
import { DiscountRow, ServiceRow } from "@/components/pos/BillPanel";
import { ApiError, pos } from "@/lib/api";
import { confirmDialog, promptDialog } from "@/lib/dialogs";
import { currencyDecimals, formatAmount } from "@/lib/money";
import { METHOD_LABEL, type PosGiftCard, type PosTab, type PosWay, type PosWays } from "@/lib/pos-types";
import { roundCash } from "@/lib/cash-count";
import { cashGuesses, newKey, noAnswer, type Bill, type Till } from "@/lib/till";

const METHODS: { key: PosWay; icon: LucideIcon }[] = [
  { key: "cash", icon: Banknote },
  { key: "card_terminal", icon: CreditCard },
  { key: "bank_transfer", icon: Landmark },
  { key: "other", icon: Ellipsis },
];

type Attempt = Parameters<typeof pos.pay>[1];
type Problem = { kind: "said" | "unknown" | "finishing"; text: string } | null;

// Taking the money. One payment has one key for as long as nobody knows what became of it,
// so pressing again after a broken connection can never take it twice.
export default function PayScreen({ till, coin, shiftId, onTillClosed, bill, offline, onBack, onPaid }: { till: Till; coin?: number | null; shiftId: number; onTillClosed: () => void; bill: Bill; offline: boolean; onBack: () => void; onPaid: (tab: PosTab) => void }) {
  const currency = till.currency;
  const [method, setMethod] = useState<PosWay>("cash");
  const [part, setPart] = useState(false);
  const [amount, setAmount] = useState("");
  const [given, setGiven] = useState("");
  const [field, setField] = useState<"amount" | "given">("given");
  const [reference, setReference] = useState("");
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>(bill.status === "closing" ? { kind: "finishing", text: "The payment is recorded, but the sale is not finished yet. Do not take the money again." } : null);

  const [ways, setWays] = useState<PosWays | null>(null);
  const [code, setCode] = useState("");
  const [card, setCard] = useState<PosGiftCard | null>(null);
  const [cardProblem, setCardProblem] = useState("");
  const taken = bill.payments.length;
  // Extra ways to pay for this bill. Without an answer the normal ones are still there.
  useEffect(() => {
    let on = true;
    pos.ways(bill.key).then(
      (w) => on && setWays(w),
      () => undefined,
    );
    return () => {
      on = false;
    };
  }, [bill.key, taken]);

  const due = bill.due;
  const used = (m: PosWay) => bill.payments.some((p) => p.method === m);
  const methods = [
    ...METHODS,
    ...(ways?.giftCard && !used("gift_card") ? [{ key: "gift_card" as const, icon: Gift }] : []),
    ...(ways?.storeCredit && !used("store_credit") ? [{ key: "store_credit" as const, icon: Wallet }] : []),
  ];
  // A balance pays as much as there is on it; the rest is the next payment.
  const balance = method === "gift_card" ? (card ? Number(card.balance) : null) : method === "store_credit" ? Number(ways?.storeCredit ?? 0) : null;
  const credit = method === "gift_card" || method === "store_credit";
  const asked = part ? typedNumber(amount) : due;
  const now = credit ? (balance === null || asked === null ? null : Math.min(balance, asked)) : asked;
  const cash = method === "cash";
  const handed = given ? typedNumber(given) : null;
  // What changes hands: only cash is rounded, the bill stays as it is.
  const coins = now !== null && cash ? roundCash(now, coin, currency) : now;
  const rounding = now !== null && coins !== null ? coins - now : 0;
  const change = cash && handed !== null && coins !== null ? Math.max(0, handed - coins) : 0;
  const short = cash && handed !== null && coins !== null && handed < coins;
  const free = due === 0 && bill.status === "open";
  const ready = now !== null && (now > 0 || free) && now <= due && !short && !offline && !busy;
  const plain = (n: number) => n.toFixed(currencyDecimals(currency));

  function done(tab: PosTab) {
    till.took(tab);
    setAttempt(null);
    setGiven("");
    setAmount("");
    setReference("");
    setCode("");
    setCard(null);
    setMethod("cash");
    if (tab.status === "paid") return onPaid(tab);
    if (tab.status === "closing") return setProblem({ kind: "finishing", text: "The payment is recorded, but the sale is not finished yet. Do not take the money again." });
    // Part of it is paid: the rest is next.
    setProblem(null);
    setPart(false);
    setField("given");
  }

  async function send(again: Attempt | null, sellAnyway = false): Promise<void> {
    setBusy(true);
    setProblem(null);
    const a = again ?? { key: newKey(), shiftId, method, amount: now!, expectedDue: due, ...(cash && handed !== null && { tendered: handed }), ...(method === "gift_card" && { giftCode: code.trim() }), ...(!credit && reference.trim() && { reference: reference.trim() }) };
    let asked = false;
    try {
      await till.settled();
      asked = true;
      done(await pos.pay(bill.key, { ...a, ...(sellAnyway && { sellAnyway }) }));
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined;
      if (code === "pos_finishing") {
        setAttempt(null);
        setProblem({ kind: "finishing", text: (err as ApiError).message });
        void till.refresh();
      } else if (code === "pos_stock") {
        const short = ((err as ApiError).details as { short?: { name: string; wanted: number; left: number }[] } | undefined)?.short ?? [];
        setBusy(false);
        if (
          await confirmDialog({
            title: "Not enough in stock",
            message: `${short.map((s) => `${s.name}: ${s.wanted} on this bill, ${s.left} in stock`).join("\n")}\n\nIf you have it in front of you, sell it. The stock is corrected below zero, so count it later.`,
            confirmLabel: "Sell anyway",
            cancelLabel: "Go back",
          })
        )
          return send(a, true);
      } else if (!asked) setProblem({ kind: "said", text: "The last changes did not reach Requital yet. No payment was recorded. Try again in a moment." });
      else if (noAnswer(err)) {
        setAttempt(a);
        setProblem({ kind: "unknown", text: "There was no answer, so we do not know yet if this payment was recorded. Press Check again. It is never recorded twice." });
      } else {
        setAttempt(null);
        setProblem({ kind: "said", text: (err as Error).message });
        void till.refresh();
        if (code === "pos_till_closed" || code === "pos_till_currency") onTillClosed();
      }
    } finally {
      setBusy(false);
    }
  }

  async function lookUp(typed = code) {
    if (!typed.trim() || busy) return;
    setBusy(true);
    setCardProblem("");
    try {
      const found = await pos.giftCard(typed.trim());
      if (found.currency !== currency) setCardProblem(`This gift card is in ${found.currency}.`);
      else setCard(found);
    } catch (err) {
      setCardProblem(noAnswer(err) ? "There was no answer. Try again." : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    setBusy(true);
    try {
      done(await pos.finish(bill.key));
    } catch (err) {
      setProblem({ kind: "finishing", text: noAnswer(err) ? "No answer yet. The payment is recorded: do not take the money again. Requital also tries by itself every minute." : (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function takeOff(key: string) {
    const why = await promptDialog({ title: "Take this payment off?", message: "Only do this if the money was not received, or you gave it back. Why?", confirmLabel: "Take it off" });
    if (!why?.trim()) return;
    setBusy(true);
    try {
      till.took(await pos.removePayment(bill.key, key, why.trim()));
      setProblem(null);
    } catch (err) {
      setProblem({ kind: "said", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const stuck = problem?.kind === "unknown" || problem?.kind === "finishing";
  // At a table: one share for each guest who has not paid yet.
  const left = (bill.guests ?? 0) - bill.payments.length;
  const people = left > 4 ? [2, 3, left] : [2, 3, 4];

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-page dark:bg-zinc-950" role="dialog" aria-modal="true" aria-label="Payment">
      <header className="flex min-h-16 shrink-0 items-center gap-2 border-b border-border bg-white px-2 pt-[env(safe-area-inset-top)] dark:border-white/10 dark:bg-zinc-900">
        <RoundButton label="Back to the bill" icon={ArrowLeft} onClick={onBack} disabled={busy || !!attempt} />
        <h1 className={`text-lg font-bold ${TITLE}`}>{bill.tables.length ? `Payment, table ${bill.tables.map((t) => t.name).join(" + ")}` : "Payment"}</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid w-full grid-cols-1 max-w-5xl gap-4 p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] md:gap-6 md:p-6">
          <div className="space-y-4">
            <div className="rounded-[18px] bg-brand-ink p-5 text-white dark:border dark:border-white/10 dark:bg-black">
              <p className="text-base text-white/75">{bill.paid > 0 ? "Left to pay" : "To pay"}</p>
              <p className="mt-1 text-[40px] font-extrabold leading-none tabular-nums tracking-[-0.02em]" data-testid="till-due">
                <Money amount={due} currency={currency} />
              </p>
              {(bill.discount || bill.service || bill.paid > 0) && (
                <div className="mt-4 space-y-1 border-t border-white/15 pt-3 [&_*]:text-white/75">
                  <DiscountRow bill={bill} currency={currency} />
                  <ServiceRow bill={bill} currency={currency} />
                  {bill.paid > 0 && (
                    <Row label="Bill">
                      <Money amount={bill.total} currency={currency} />
                    </Row>
                  )}
                </div>
              )}
            </div>

            {bill.payments.length > 0 && (
              <ul className="overflow-hidden rounded-[18px] border border-border bg-white dark:border-white/10 dark:bg-zinc-900" aria-label="Payments so far">
                {bill.payments.map((p) => (
                  <li key={p.key} className="flex min-h-[60px] items-center gap-3 border-b border-border-light ps-4 pe-1 last:border-0 dark:border-white/5">
                    <CircleCheck className="size-5 shrink-0 text-success" aria-hidden="true" />
                    <span className={`min-w-0 flex-1 truncate text-base font-semibold ${TITLE}`}>{METHOD_LABEL[p.method] ?? p.method}</span>
                    <span className={`tabular-nums text-base font-semibold ${TITLE}`}>
                      <Money amount={p.amount} currency={currency} />
                    </span>
                    {bill.status === "open" ? <RoundButton label={`Take off ${METHOD_LABEL[p.method]}`} icon={X} onClick={() => void takeOff(p.key)} disabled={busy} /> : <span className="w-3" />}
                  </li>
                ))}
              </ul>
            )}

            {!stuck && !free && (
              <>
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="How it is paid">
                  {methods.map(({ key, icon: Icon }) => (
                    <button key={key} type="button" role="radio" aria-checked={method === key} onClick={() => { setMethod(key); if (key !== "cash") setField("amount"); else setField(part ? "amount" : "given"); }} className={`${CHOICE} ${chosen(method === key)} flex min-h-[64px] items-center gap-2.5 px-4 text-start`}>
                      <Icon className="size-6 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                      <span className="leading-tight">{METHOD_LABEL[key]}</span>
                    </button>
                  ))}
                </div>
                <button type="button" aria-pressed={part} onClick={() => { setPart(!part); setAmount(""); setField(part ? "given" : "amount"); }} className={`${PLAIN} ${part ? "!bg-accent-tint !text-accent-text dark:!bg-accent/25 dark:!text-brand-mint" : ""}`}>
                  <Split className="size-5" aria-hidden="true" />
                  {part ? "Take the whole amount instead" : "Split this payment"}
                </button>
              </>
            )}
          </div>

          <div className="space-y-4">
            {problem && (
              <div role="alert" className={`rounded-[18px] p-4 text-base font-medium ${problem.kind === "said" ? "bg-danger-bg text-danger-text dark:bg-red-950 dark:text-red-200" : "bg-warning-bg text-warning-text dark:bg-amber-950 dark:text-amber-200"}`}>
                {problem.text}
              </div>
            )}
            {offline && !problem && <div className="rounded-[18px] bg-warning-bg p-4 text-base font-medium text-warning-text dark:bg-amber-950 dark:text-amber-200">No internet. A payment cannot be recorded now. The bill is safe on this device.</div>}

            {stuck ? (
              <button type="button" disabled={busy} onClick={() => (problem?.kind === "finishing" ? void finish() : void send(attempt))} className={MAIN}>
                {busy && <LoaderCircle className="size-5 animate-spin" aria-hidden="true" />}
                {problem?.kind === "finishing" ? "Try again" : "Check again"}
              </button>
            ) : free ? (
              <button type="button" disabled={!ready} onClick={() => void send(null)} className={MAIN}>
                Nothing to pay. Finish the sale
              </button>
            ) : (
              <>
                {part && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-3 gap-2">
                      {people.map((n) => (
                        <button key={n} type="button" onClick={() => { setAmount(plain(Math.ceil((due / n) * 10 ** currencyDecimals(currency) - 1e-6) / 10 ** currencyDecimals(currency))); setField(cash ? "given" : "amount"); }} className={`${CHOICE} ${chosen(false)} leading-tight`}>
                          1 of {n}
                          {n === left && <span className="block text-sm font-medium">guests</span>}
                        </button>
                      ))}
                    </div>
                    <AmountBox label="This payment" value={amount} currency={currency} on={field === "amount"} onFocus={() => setField("amount")} />
                  </div>
                )}
                {cash && Math.abs(rounding) > 1e-9 && (
                  <div className="space-y-1 rounded-[18px] border border-border bg-white p-4 dark:border-white/10 dark:bg-zinc-900" data-testid="till-rounding">
                    <Row label="Cash rounding">
                      {rounding < 0 && "-"}
                      <Money amount={Math.abs(rounding)} currency={currency} />
                    </Row>
                    <Row label="Cash to take" strong>
                      <Money amount={coins!} currency={currency} />
                    </Row>
                  </div>
                )}
                {cash && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => setGiven(coins !== null ? plain(coins) : "")} className={`${CHOICE} ${chosen(handed !== null && handed === coins)} flex-1`}>
                        Exact
                      </button>
                      {cashGuesses(coins ?? due, currency).map((n) => (
                        <button key={n} type="button" onClick={() => setGiven(plain(n))} className={`${CHOICE} ${chosen(handed === n)} flex-1 tabular-nums`}>
                          {Number.isInteger(n) ? n : formatAmount(n, currency)}
                        </button>
                      ))}
                    </div>
                    <AmountBox label="Cash given" value={given} currency={currency} on={field === "given"} onFocus={() => setField("given")} hint={coins !== null ? formatAmount(coins, currency) : ""} />
                  </div>
                )}
                {method === "gift_card" && !card && (
                  <form
                    className="space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void lookUp();
                    }}
                  >
                    <input aria-label="Gift card code" autoFocus value={code} maxLength={60} autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={(e) => { setCode(e.target.value); setCardProblem(""); }} placeholder="Type or scan the gift card code" className={`${FIELD} uppercase placeholder:normal-case`} />
                    {cardProblem && <p role="alert" className="text-base font-medium text-danger-text dark:text-red-300">{cardProblem}</p>}
                    {ways?.example && (
                      <button type="button" disabled={busy} onClick={() => { setCode(ways.example!); void lookUp(ways.example!); }} className={PLAIN}>
                        Try it with {ways.example}
                      </button>
                    )}
                    <button type="submit" disabled={busy || offline || code.trim().length < 4} className={MAIN}>
                      {busy && <LoaderCircle className="size-5 animate-spin" aria-hidden="true" />}
                      Check the card
                    </button>
                  </form>
                )}
                {credit && balance !== null && (
                  <div className="rounded-[18px] border border-border bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
                    <Row label={card && method === "gift_card" ? `Gift card ending in ${card.last4}` : `Store credit of ${bill.customer?.name ?? "the customer"}`} strong>
                      <Money amount={balance} currency={currency} />
                    </Row>
                    {now !== null && now < (asked ?? 0) && <p className={`mt-1 text-base ${SOFT}`}>This does not cover everything. The rest is the next payment.</p>}
                    {method === "gift_card" && (
                      <button type="button" disabled={busy} onClick={() => { setCard(null); setCode(""); }} className={`${PLAIN} mt-3`}>
                        Use another card
                      </button>
                    )}
                  </div>
                )}
                {!cash && !credit && (
                  <>
                    {method === "card_terminal" && (
                      <p className={`text-base ${SOFT}`}>
                        Type <strong className={`tabular-nums ${TITLE}`}>{now === null ? "the amount" : <Money amount={now} currency={currency} />}</strong> on your card machine. Press the button below only when the machine says it is approved.
                      </p>
                    )}
                    <input aria-label="Reference" value={reference} maxLength={80} autoComplete="off" onChange={(e) => setReference(e.target.value)} placeholder={method === "card_terminal" ? "Approval code, if you want to keep it" : "Reference, if there is one"} className={FIELD} />
                    <p className={`text-sm ${SOFT}`}>Never type a card number here.</p>
                  </>
                )}
                {(cash || part) && <Keypad value={field === "amount" ? amount : given} onChange={field === "amount" ? setAmount : setGiven} currency={currency} />}
                {(!credit || balance !== null) && <div className="sticky bottom-0 -mx-4 bg-page px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 md:static md:mx-0 md:p-0 dark:bg-zinc-950">
                  {cash && (short || change > 0) && (
                    <div className="mb-2 flex items-baseline justify-between px-1" aria-live="polite">
                      <span className={`text-lg font-semibold ${short ? "text-danger-text dark:text-red-300" : TITLE}`}>{short ? "Still missing" : "Change"}</span>
                      <span className={`text-3xl font-extrabold tabular-nums ${short ? "text-danger-text dark:text-red-300" : "text-accent-text dark:text-brand-mint"}`}>
                        <Money amount={short ? coins! - handed! : change} currency={currency} />
                      </span>
                    </div>
                  )}
                  <button type="button" disabled={!ready} onClick={() => void send(null)} className={MAIN} data-testid="till-take">
                    {busy && <LoaderCircle className="size-5 animate-spin" aria-hidden="true" />}
                    {credit ? "Use" : cash ? "Cash received" : method === "card_terminal" ? "Approved, card paid" : "Payment received"}
                    {now !== null && now > 0 && (part || credit) && (
                      <span className="tabular-nums">
                        <Money amount={now} currency={currency} />
                      </span>
                    )}
                  </button>
                </div>}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function AmountBox({ label, value, currency, on, onFocus, hint = "" }: { label: string; value: string; currency: string; on: boolean; onFocus: () => void; hint?: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onFocus} className={`flex min-h-[64px] w-full cursor-pointer items-center justify-between gap-3 rounded-[14px] border-2 bg-white px-4 dark:bg-zinc-900 ${on ? "border-accent dark:border-brand-mint" : "border-border dark:border-white/15"}`}>
      <span className={`text-base font-semibold ${SOFT}`}>{label}</span>
      <span className={`text-2xl font-extrabold tabular-nums ${value ? TITLE : "text-text-faint"}`}>
        {value || hint || "0"} <span className="text-base font-semibold">{currency}</span>
      </span>
    </button>
  );
}
