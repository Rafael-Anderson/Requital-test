"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { dayText } from "@/lib/buying";
import { HOME, QUOTE_LABELS, sales, type QuoteRow, type QuoteState } from "@/lib/company-sales";
import { useLoad } from "@/lib/useBuying";
import { useOutletFilter } from "@/lib/outlet-context";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import { CardList, CardListItem } from "@/components/ui/CardList";
import LoadFailed from "@/components/ui/LoadFailed";
import Select from "@/components/ui/Select";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/Table";
import CreateButton from "@/components/phone/CreateButton";
import Frame from "@/components/company/Frame";
import { ListEmpty, NotSet, Pager, QuoteChip, RowLink, SearchBox, smallText } from "@/components/company/parts";

const STATES: QuoteState[] = ["draft", "sent", "seen", "accepted", "declined", "expired", "cancelled"];

export default function QuotesPage() {
  const { selectedOutletId } = useOutletFilter();
  const [state, setState] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const key = `${selectedOutletId}|${state}|${search}|${page}`;
  const { data, error, reload } = useLoad(() => sales.quotes({ state, search, page, outletId: selectedOutletId }), key);
  const newOne = (
    <Link href={`${HOME}/quotes/new`}>
      <Button variant="primary">
        <Plus className="size-4" />
        New quote
      </Button>
    </Link>
  );
  return (
    <Frame
      title="Quotes"
      branch
      actions={
        <CreateButton label="New quote" href={`${HOME}/quotes/new`}>
          {newOne}
        </CreateButton>
      }
    >
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <SearchBox
          label="Find a quote"
          placeholder="Number, title or customer"
          onSearch={(q) => {
            setPage(1);
            setSearch(q);
          }}
        />
        <div className="w-full md:w-48">
          <Select
            label="Show"
            value={state}
            onChange={(e) => {
              setPage(1);
              setState(e.target.value);
            }}
          >
            <option value="">All quotes</option>
            <option value="open">Waiting for an answer</option>
            {STATES.map((s) => (
              <option key={s} value={s}>
                {QUOTE_LABELS[s]}
                {data?.counts[s] ? ` (${data.counts[s]})` : ""}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {!data ? (
        error ? <LoadFailed what="quotes" onRetry={reload} /> : <TableSkeleton rows={6} cols={6} />
      ) : data.data.length === 0 ? (
        search || state ? (
          <ListEmpty title="Nothing found" text="Try another word, or show all quotes." />
        ) : (
          <ListEmpty title="No quotes yet" text="A quote says what you would deliver and for how much. The customer reads it on their phone, chooses extras and signs." action={newOne} />
        )
      ) : (
        <>
          <CardList>
            {data.data.map((q) => (
              <CardListItem key={q.id} href={`${HOME}/quotes/${q.id}`} openLabel={`Open ${q.number}`} actions={<QuoteChip q={q} />}>
                <div className="truncate text-[15px] font-semibold text-text-primary dark:text-zinc-100">{q.company.name}</div>
                <div className={`truncate ${smallText}`}>{q.title ?? q.number}</div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-3 text-sm">
                  <Total q={q} />
                  <span className={smallText}>{q.order ? `Order #${q.order.number}` : `Until ${dayText(q.validUntil)}`}</span>
                </div>
              </CardListItem>
            ))}
          </CardList>
          <Table className="hidden md:block [&_td.text-end]:whitespace-nowrap">
            <THead>
              <TR>
                <TH className="text-start">Quote</TH>
                <TH className="text-start">Customer</TH>
                <TH className="text-start">Valid until</TH>
                <TH className="text-end">Total</TH>
                <TH className="text-start max-lg:hidden">Order</TH>
                <TH className="text-start">Status</TH>
              </TR>
            </THead>
            <TBody>
              {data.data.map((q) => (
                <TR key={q.id}>
                  <TD>
                    <RowLink href={`${HOME}/quotes/${q.id}`}>{q.number}</RowLink>
                    {q.title && <div className="max-w-56 truncate text-xs text-text-muted dark:text-zinc-400">{q.title}</div>}
                  </TD>
                  <TD>
                    {q.company.name}
                    {q.personName && <div className="text-xs text-text-muted dark:text-zinc-400">{q.personName}</div>}
                  </TD>
                  <TD>{dayText(q.validUntil)}</TD>
                  <TD className="text-end">
                    <Total q={q} />
                  </TD>
                  <TD className="max-lg:hidden">{q.order ? <RowLink href={`/orders/${q.order.id}`}>#{q.order.number}</RowLink> : <NotSet />}</TD>
                  <TD>
                    <QuoteChip q={q} />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </Frame>
  );
}

const Total = ({ q }: { q: QuoteRow }) =>
  q.total === null ? <span className={smallText}>Not sent yet</span> : <span className="font-bold tabular-nums text-text-primary dark:text-zinc-100"><Money amount={q.total} currency={q.currency} /></span>;
