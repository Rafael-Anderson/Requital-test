"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Download, Plus } from "lucide-react";
import { BILL_SHOW, buying, dayText, localDay, sumMoney, type BillRow } from "@/lib/buying";
import { useAct, useLoad } from "@/lib/useBuying";
import { useAuth } from "@/lib/auth-context";
import { isAdminOrManager } from "@/lib/access";
import { formatMoney } from "@/lib/money";
import { useOutletFilter } from "@/lib/outlet-context";
import Button from "@/components/ui/Button";
import { CardList, CardListItem } from "@/components/ui/CardList";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/Table";
import ActionBar from "@/components/phone/ActionBar";
import CreateButton from "@/components/phone/CreateButton";
import Money from "@/components/Money";
import Frame from "@/components/buying/Frame";
import PayModal from "@/components/buying/PayModal";
import { BillChip, ListEmpty, NotSet, RowLink, smallText } from "@/components/buying/parts";

type Show = keyof typeof BILL_SHOW;
const EMPTY: Record<Show, [string, string]> = {
  open: ["No bills to pay", "Add a supplier's bill here: type it, upload it or take a photo."],
  look: ["Nothing needs a look", "A bill whose quantity or price is not what you ordered shows here."],
  draft: ["No bills waiting", "Bills that are typed in but not confirmed yet show here."],
  done: ["No finished bills yet", "Paid and cancelled bills move here."],
};

export default function BillsPage() {
  return (
    <Suspense>
      <Bills />
    </Suspense>
  );
}

function Bills() {
  const router = useRouter();
  const asked = useSearchParams().get("show");
  const show: Show = asked && asked in BILL_SHOW ? (asked as Show) : "open";
  const { user } = useAuth();
  const manages = isAdminOrManager(user);
  const { selectedOutletId } = useOutletFilter();
  const { act, busy } = useAct();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [chosen, setChosen] = useState<Map<number, BillRow>>(new Map());
  const [paying, setPaying] = useState(false);
  const { data, error, reload } = useLoad(() => buying.bills({ show, outletId: selectedOutletId, q, page }), `${show}|${selectedOutletId}|${q}|${page}`);

  const select = manages && show === "open";
  const list = [...chosen.values()];
  const toggle = (b: BillRow) =>
    setChosen((m) => {
      const next = new Map(m);
      if (!next.delete(b.id)) next.set(b.id, b);
      return next;
    });
  const currencies = [...new Set(list.map((b) => b.currency))];
  const sum = currencies.map((c) => formatMoney(sumMoney(list.filter((b) => b.currency === c).map((b) => Number(b.left)), c), c)).join(" and ");
  const go = (s: Show) => {
    setChosen(new Map());
    setPage(1);
    router.replace(s === "open" ? "/buying/bills" : `/buying/bills?show=${s}`);
  };
  const due = (b: BillRow) => {
    if (b.kind === "credit") return <span className={smallText}>Credit note</span>;
    if (!b.dueDate) return <NotSet />;
    const late = Number(b.left) > 0 && b.status === "confirmed" && b.dueDate < localDay();
    return <span className={late ? "font-semibold text-danger-text dark:text-red-300" : ""}>{late ? `Late since ${dayText(b.dueDate)}` : dayText(b.dueDate)}</span>;
  };
  // Paying and money coming back are two different records.
  const mixed = new Set(list.map((b) => b.kind)).size > 1;

  return (
    <Frame
      title="Bills"
      branch
      actions={
        <CreateButton label="Add a bill" href="/buying/bills/new">
          <Link href="/buying/bills/new">
            <Button variant="primary">
              <Plus className="size-4" />
              Add bill
            </Button>
          </Link>
        </CreateButton>
      }
    >
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="max-md:w-full max-md:overflow-x-auto">
          <SegmentedToggle value={show} onChange={go} options={(Object.keys(BILL_SHOW) as Show[]).map((s) => ({ value: s, label: BILL_SHOW[s] }))} />
        </div>
        <form
          className="w-full md:w-64"
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setQ(text.trim());
          }}
        >
          <Input
            label="Find a bill"
            type="search"
            placeholder="Number or supplier"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (!e.target.value) setQ("");
            }}
          />
        </form>
      </div>

      {select && list.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-accent-tint px-4 py-2.5 text-sm font-semibold text-accent-text max-md:hidden dark:bg-accent/20 dark:text-brand-mint">
          <span>
            {list.length} chosen, {sum}
          </span>
          <span className="flex flex-wrap gap-2">
            <Button onClick={() => setChosen(new Map())}>Clear</Button>
            <Button disabled={busy || list.some((b) => b.kind === "credit")} onClick={() => void act(() => buying.bankList(list.map((b) => b.id)))}>
              <Download className="size-4" />
              List for the bank
            </Button>
            <Button variant="primary" disabled={mixed} onClick={() => setPaying(true)}>
              Record payment
            </Button>
          </span>
        </div>
      )}

      {!data ? (
        error ? <LoadFailed what="bills" onRetry={reload} /> : <TableSkeleton rows={5} cols={6} />
      ) : data.bills.length === 0 ? (
        q ? <ListEmpty title="Nothing found" text="Try the number on the bill, or part of the supplier's name." /> : <ListEmpty title={EMPTY[show][0]} text={EMPTY[show][1]} />
      ) : (
        <>
          <CardList
            selectAll={
              select
                ? {
                    checked: data.bills.every((b) => chosen.has(b.id)),
                    label: "Choose all",
                    onChange: () => setChosen(data.bills.every((b) => chosen.has(b.id)) ? new Map() : new Map(data.bills.map((b) => [b.id, b]))),
                  }
                : undefined
            }
          >
            {data.bills.map((b) => (
              <CardListItem
                key={b.id}
                href={`/buying/bills/${b.id}`}
                openLabel={`Open ${b.supplierNumber ?? b.number}`}
                select={select ? { checked: chosen.has(b.id), onChange: () => toggle(b), label: `Choose ${b.supplierNumber ?? b.number}` } : undefined}
                actions={<BillChip state={b.state} />}
              >
                <div className="truncate text-[15px] font-semibold text-text-primary dark:text-zinc-100">{b.supplierName}</div>
                <div className={`truncate ${smallText}`}>{b.supplierNumber ?? b.number}</div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-3 text-sm">
                  <span className="font-bold text-text-primary dark:text-zinc-100">
                    <Money amount={show === "open" ? b.left : b.total} currency={b.currency} />
                  </span>
                  {due(b)}
                </div>
              </CardListItem>
            ))}
          </CardList>
          <Table className="hidden md:block [&_td.text-end]:whitespace-nowrap">
            <THead>
              <TR>
                {select && <TH className="w-10"></TH>}
                <TH className="text-start">Supplier</TH>
                <TH className="text-start">Bill</TH>
                <TH className="text-start max-lg:hidden">Date</TH>
                <TH className="text-start">Pay before</TH>
                <TH className="text-end">Total</TH>
                <TH className="text-end">Left to pay</TH>
                <TH className="text-start">Check</TH>
              </TR>
            </THead>
            <TBody>
              {data.bills.map((b) => (
                <TR key={b.id}>
                  {select && (
                    <TD>
                      <input type="checkbox" aria-label={`Choose ${b.supplierNumber ?? b.number}`} checked={chosen.has(b.id)} onChange={() => toggle(b)} className="size-4 accent-accent" />
                    </TD>
                  )}
                  <TD>{b.supplierName}</TD>
                  <TD>
                    <RowLink href={`/buying/bills/${b.id}`}>{b.supplierNumber ?? b.number}</RowLink>
                    {b.supplierNumber && <div className="text-xs text-text-muted dark:text-zinc-400">{b.number}</div>}
                  </TD>
                  <TD className="max-lg:hidden">{dayText(b.billDate)}</TD>
                  <TD>{due(b)}</TD>
                  <TD className="text-end">
                    <Money amount={b.total} currency={b.currency} />
                  </TD>
                  <TD className="text-end font-semibold">
                    <Money amount={b.status === "void" ? 0 : b.left} currency={b.currency} />
                  </TD>
                  <TD>
                    <BillChip state={b.state} />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          {(page > 1 || data.more) && (
            <div className="mt-4 flex items-center justify-between text-sm">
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

      <ActionBar on={select && list.length > 0} desktop="hidden">
        {select && list.length > 0 && (
          <Button variant="primary" disabled={mixed} onClick={() => setPaying(true)}>
            Record payment, {sum}
          </Button>
        )}
      </ActionBar>
      {paying && (
        <PayModal
          bills={list}
          onClose={() => setPaying(false)}
          onPaid={() => {
            setChosen(new Map());
            reload();
          }}
        />
      )}
    </Frame>
  );
}
