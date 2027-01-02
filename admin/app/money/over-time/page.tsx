"use client";

import { Suspense, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { books, monthText, type Asset, type Loan } from "@/lib/books";
import { dayText, plural } from "@/lib/buying";
import { confirmDialog } from "@/lib/dialogs";
import { formatMoney } from "@/lib/money";
import { useAct, useLoad } from "@/lib/useBuying";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import { CardRowMenu, type CardMenuItem } from "@/components/ui/CardList";
import LoadFailed from "@/components/ui/LoadFailed";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import { TableSkeleton } from "@/components/ui/Skeleton";
import CreateButton from "@/components/phone/CreateButton";
import { AssetModal, LoanModal, PayLoanModal, RepeatingModal, SellModal, SpreadModal } from "@/components/money/PlanModals";
import Frame, { Chip, Hint, ListEmpty, Row, Rows, smallText } from "@/components/money/parts";

type Show = "repeating" | "ahead" | "own" | "loans";
const SHOW: { value: Show; label: string; add: string; why: string; empty: [string, string] }[] = [
  { value: "repeating", label: "Repeating", add: "New repeating cost", why: "Rent, wages, internet: typed once, and asked about every time.", empty: ["No repeating costs yet", "Add your rent, and Requital asks on its day whether it was paid."] },
  { value: "ahead", label: "Paid ahead", add: "Paid ahead", why: "Paid once for many months. Each month gets its part of the cost.", empty: ["Nothing paid ahead", "Add a year of rent or your trade licence here, and each month gets its part."] },
  { value: "own", label: "Things you own", add: "Something you own", why: "Each month a part of the price becomes a cost, until only the value at the end is left.", empty: ["Nothing here yet", "Add a van, a fridge or the shop's furniture."] },
  { value: "loans", label: "Loans", add: "New loan", why: "What you borrowed, what you paid back and what is left.", empty: ["No loans", "When somebody lends the shop money, write it down here."] },
];
const EVERY = (n: number) => (n === 1 ? "Every month" : n === 12 ? "Every year" : `Every ${n} months`);

// How far something is, for eyes that do not want to read the numbers.
const Bar = ({ part }: { part: number }) => (
  <span aria-hidden="true" className="mt-2 block h-1.5 overflow-hidden rounded-full bg-border-light dark:bg-white/10">
    <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.min(100, Math.max(0, part * 100))}%` }} />
  </span>
);

function OverTime() {
  const asked = useSearchParams().get("show");
  const [show, setShow] = useState<Show>(SHOW.find((s) => s.value === asked)?.value ?? "repeating");
  const [open, setOpen] = useState<"add" | { sell: Asset } | { pay: Loan } | null>(null);
  const { act } = useAct();
  const now = SHOW.find((s) => s.value === show)!;
  const { data, error, reload } = useLoad(async () => {
    if (show === "repeating") return { show, items: (await books.repeating()).items };
    if (show === "ahead") return { show, items: (await books.spreads()).items };
    if (show === "own") return { show, items: (await books.assets()).items };
    return { show, items: (await books.loans()).items };
  }, show);
  const here = data?.show === show ? data : null;
  const close = () => setOpen(null);
  const sure = async (title: string, message: string, confirmLabel: string, action: () => Promise<unknown>) => {
    if ((await confirmDialog({ title, message, confirmLabel, destructive: true })) && (await act(action, "Done"))) reload();
  };
  const back = (action: () => Promise<unknown>): CardMenuItem => ({ label: "Take back", danger: true, onClick: () => void sure("Take this back?", "It stays in the list, crossed out. What it did to your books is turned round.", "Take back", action) });
  const menu = (name: string, items: CardMenuItem[]) => <CardRowMenu label={`More actions for ${name}`} items={items} />;
  const gone = <Chip tone="quiet">Taken back</Chip>;

  let rows: ReactNode = null;
  if (here?.show === "repeating")
    rows = here.items.map((r) => (
      <Row
        key={r.id}
        title={r.description}
        chip={r.stopped ? <Chip tone="quiet">Stopped</Chip> : !r.nextOn && <Chip tone="quiet">Over</Chip>}
        sub={[EVERY(r.everyMonths), !r.stopped && r.nextOn && `next on ${dayText(r.nextOn)}`, r.outletName, r.labelName].filter(Boolean).join(", ")}
        amount={r.total}
        currency={r.currency}
        end={r.stopped || !r.nextOn ? undefined : menu(r.description, [{ label: "Stop", danger: true, onClick: () => void sure(`Stop ${r.description}?`, "It is not asked about any more. What was paid stays.", "Stop", () => books.stopRepeating(r.id)) }])}
      />
    ));
  if (here?.show === "ahead")
    rows = here.items.map((s) => (
      <Row
        key={s.id}
        title={s.description}
        chip={s.voided && gone}
        faded={s.voided}
        sub={
          <>
            {formatMoney(s.perMonth, s.currency)} a month from {monthText(s.firstMonth)}, {s.monthsDone} of {plural(s.months, "month")} gone. Left: {formatMoney(s.left, s.currency)}
            <Bar part={s.monthsDone / s.months} />
          </>
        }
        amount={s.netAmount}
        currency={s.currency}
        end={s.voided ? undefined : menu(s.description, [back(() => books.voidSpread(s.id))])}
      />
    ));
  if (here?.show === "own")
    rows = here.items.map((a) => (
      <Row
        key={a.id}
        title={a.name}
        chip={a.voided ? gone : a.soldOn && <Chip tone="quiet">Gone since {dayText(a.soldOn)}</Chip>}
        faded={a.voided}
        sub={
          <>
            Bought {dayText(a.boughtOn)} for {formatMoney(a.cost, a.currency)} without VAT{a.outletName ? `, ${a.outletName}` : ""}.{a.soldOn ? ` You got ${formatMoney(a.soldFor, a.currency)}.` : ` Loses ${formatMoney(a.perMonth, a.currency)} a month.`}
            {!a.soldOn && <Bar part={Number(a.lost) / Number(a.cost)} />}
          </>
        }
        amount={a.soldOn ? undefined : a.worth}
        currency={a.currency}
        end={a.voided || a.soldOn ? undefined : menu(a.name, [{ label: "Sold or thrown away", onClick: () => setOpen({ sell: a }) }, back(() => books.voidAsset(a.id))])}
      />
    ));

  return (
    <>
      <div className="mb-4">
        <SegmentedToggle value={show} options={SHOW} onChange={setShow} />
      </div>
      <div className="flex items-start justify-between gap-3 md:mb-4">
        <Hint>{now.why}</Hint>
        <CreateButton label={now.add} onClick={() => setOpen("add")}>
          <Button variant="primary" className="shrink-0" onClick={() => setOpen("add")}>
            <Plus className="size-4" />
            {now.add}
          </Button>
        </CreateButton>
      </div>
      {!here ? (
        error ? <LoadFailed what="this list" onRetry={reload} /> : <TableSkeleton rows={4} cols={3} />
      ) : here.items.length === 0 ? (
        <ListEmpty title={now.empty[0]} text={now.empty[1]} />
      ) : here.show === "loans" ? (
        <div className="space-y-4">
          {here.items.map((l) => (
            <section key={l.id} className={`overflow-hidden rounded-[18px] border border-border bg-surface dark:border-white/10 dark:bg-zinc-900 ${l.voided ? "opacity-60" : ""}`}>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3">
                <div className="min-w-32 flex-1">
                  <h2 className="flex flex-wrap items-center gap-2 text-[15px] font-bold text-text-primary dark:text-zinc-50">
                    {l.lender} {l.voided && gone}
                  </h2>
                  <p className={smallText}>
                    {formatMoney(l.amount, l.currency)} on {dayText(l.takenOn)}
                  </p>
                </div>
                <div className="text-end">
                  <p className="text-[15px] font-bold tabular-nums">
                    <Money amount={l.left} currency={l.currency} />
                  </p>
                  <p className={smallText}>left to pay back</p>
                </div>
                {!l.voided && (
                  <span className="flex items-center gap-1 max-md:w-full max-md:justify-between">
                    {Number(l.left) > 0 && (
                      <Button size="sm" className="max-md:min-h-11" onClick={() => setOpen({ pay: l })}>
                        I paid some
                      </Button>
                    )}
                    {menu(l.lender, [back(() => books.voidLoan(l.id))])}
                  </span>
                )}
              </div>
              {l.payments.length > 0 && (
                <ul className="border-t border-border-light text-sm dark:border-white/10">
                  {l.payments.map((x) => (
                    <li key={x.id} className="flex min-h-11 items-center justify-between gap-3 border-t border-border-light px-4 py-1 first:border-0 dark:border-white/10">
                      <span className={x.voided ? "line-through opacity-60" : ""}>
                        {dayText(x.paidOn)}: {formatMoney(x.principal, l.currency)}
                        {Number(x.interest) > 0 && ` and ${formatMoney(x.interest, l.currency)} interest`}
                      </span>
                      {!x.voided && !l.voided && menu(dayText(x.paidOn), [back(() => books.voidLoanPayment(x.id))])}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      ) : (
        <Rows>{rows}</Rows>
      )}
      {open === "add" && show === "repeating" && <RepeatingModal onClose={close} onDone={reload} />}
      {open === "add" && show === "ahead" && <SpreadModal onClose={close} onDone={reload} />}
      {open === "add" && show === "own" && <AssetModal onClose={close} onDone={reload} />}
      {open === "add" && show === "loans" && <LoanModal onClose={close} onDone={reload} />}
      {open && typeof open === "object" && "sell" in open && <SellModal asset={open.sell} onClose={close} onDone={reload} />}
      {open && typeof open === "object" && "pay" in open && <PayLoanModal loan={open.pay} onClose={close} onDone={reload} />}
    </>
  );
}

export default function OverTimePage() {
  return (
    <Frame title="Over time">
      <Suspense>
        <OverTime />
      </Suspense>
    </Frame>
  );
}
