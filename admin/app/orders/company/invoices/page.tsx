"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight, Plus } from "lucide-react";
import { plural } from "@/lib/buying";
import { HOME, sales } from "@/lib/company-sales";
import { useLoad } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import LoadFailed from "@/components/ui/LoadFailed";
import Select from "@/components/ui/Select";
import { TableSkeleton } from "@/components/ui/Skeleton";
import CreateButton from "@/components/phone/CreateButton";
import Frame from "@/components/company/Frame";
import { InvoiceTable } from "@/components/company/Lists";
import { ListEmpty, Pager, SearchBox } from "@/components/company/parts";

export default function InvoicesPage() {
  const [show, setShow] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [state, kind] = show.startsWith("k:") ? ["", show.slice(2)] : [show, ""];
  const { data, error, reload } = useLoad(() => sales.invoices({ state, kind, search, page }), `${show}|${search}|${page}`);
  const { data: waiting } = useLoad(() => sales.waiting(), "waiting");
  const ready = (waiting ?? []).reduce((n, w) => n + w.orders.filter((o) => !o.waitsFor).length, 0);
  const add = (
    <Link href={`${HOME}/invoices/new`}>
      <Button variant="primary">
        <Plus className="size-4" />
        Make an invoice
      </Button>
    </Link>
  );
  return (
    <Frame
      title="Invoices"
      actions={
        <CreateButton label="Make an invoice" href={`${HOME}/invoices/new`}>
          {add}
        </CreateButton>
      }
    >
      {ready > 0 && (
        <Link href={`${HOME}/invoices/new`} className="mb-4 flex min-h-12 items-center justify-between gap-3 rounded-2xl bg-accent-tint px-4 py-3 text-sm font-semibold text-accent-text dark:bg-accent/20 dark:text-brand-mint">
          {plural(ready, "order")} can go on an invoice now
          <ChevronRight className="size-4 rtl:rotate-180" aria-hidden="true" />
        </Link>
      )}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <SearchBox
          label="Find an invoice"
          placeholder="Number or customer"
          onSearch={(q) => {
            setPage(1);
            setSearch(q);
          }}
        />
        <div className="w-full md:w-48">
          <Select
            label="Show"
            value={show}
            onChange={(e) => {
              setPage(1);
              setShow(e.target.value);
            }}
          >
            <option value="">Everything</option>
            <option value="open">To be paid</option>
            <option value="late">Late</option>
            <option value="paid">Paid</option>
            <option value="k:deposit">Deposit invoices</option>
            <option value="k:credit">Credit notes</option>
            <option value="k:proforma">Pro forma</option>
          </Select>
        </div>
      </div>
      {!data ? (
        error ? <LoadFailed what="invoices" onRetry={reload} /> : <TableSkeleton rows={6} cols={6} />
      ) : data.data.length === 0 ? (
        search || show ? (
          <ListEmpty title="Nothing found" text="Try another word, or show everything." />
        ) : (
          <ListEmpty title="No invoices yet" text="Make one from an order of a company: for everything, a part of it, or several orders together." />
        )
      ) : (
        <>
          <InvoiceTable rows={data.data} />
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </Frame>
  );
}
