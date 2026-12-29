"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { plural } from "@/lib/buying";
import { HOME, sales, type CompanyRow } from "@/lib/company-sales";
import { useAuth } from "@/lib/auth-context";
import { isAdminOrManager } from "@/lib/access";
import { useLoad } from "@/lib/useBuying";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import { CardList, CardListItem } from "@/components/ui/CardList";
import LoadFailed from "@/components/ui/LoadFailed";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/Table";
import CreateButton from "@/components/phone/CreateButton";
import Frame from "@/components/company/Frame";
import { ListEmpty, Pager, RowLink, SearchBox, smallText } from "@/components/company/parts";

export default function CompaniesPage() {
  const { user } = useAuth();
  const manages = isAdminOrManager(user);
  const [state, setState] = useState<"active" | "archived">("active");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad(() => sales.companies({ state, search, page }), `${state}|${search}|${page}`);
  const add = (
    <Link href={`${HOME}/companies/new`}>
      <Button variant="primary">
        <Plus className="size-4" />
        Add a company
      </Button>
    </Link>
  );
  const about = (c: CompanyRow) => [c.kind === "person" ? "Person" : c.people ? plural(c.people, "person", "people") : null, c.phone].filter(Boolean).join(", ");
  const owes = (c: CompanyRow) =>
    c.owes.map((o) => (
      <span key={o.currency} className="block font-bold tabular-nums text-text-primary dark:text-zinc-100">
        <Money amount={o.open} currency={o.currency} />
        {o.late > 0 && (
          <span className="block text-xs font-semibold text-danger-text dark:text-red-300">
            <Money amount={o.late} currency={o.currency} /> late
          </span>
        )}
      </span>
    ));
  return (
    <Frame
      title="Companies"
      actions={
        <CreateButton label="Add a company" href={`${HOME}/companies/new`}>
          {add}
        </CreateButton>
      }
    >
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <SearchBox
          label="Find a company"
          placeholder="Name, phone, email or tax number"
          onSearch={(q) => {
            setPage(1);
            setSearch(q);
          }}
        />
        <SegmentedToggle
          value={state}
          onChange={(s) => {
            setPage(1);
            setState(s);
          }}
          options={[
            { value: "active", label: "In use" },
            { value: "archived", label: "Archived" },
          ]}
        />
      </div>
      {!data ? (
        error ? <LoadFailed what="companies" onRetry={reload} /> : <TableSkeleton rows={6} cols={4} />
      ) : data.data.length === 0 ? (
        search || state === "archived" ? (
          <ListEmpty title="Nothing found" text={state === "archived" ? "Archived companies show here." : "Try another word."} />
        ) : (
          <ListEmpty title="No companies yet" text="Add a hotel, an office or a wedding couple once, with its people and addresses, and use it in every quote and invoice." action={add} />
        )
      ) : (
        <>
          <CardList>
            {data.data.map((c) => (
              <CardListItem key={c.id} href={`${HOME}/companies/${c.id}`} openLabel={`Open ${c.name}`}>
                <div className="truncate text-[15px] font-semibold text-text-primary dark:text-zinc-100">{c.name}</div>
                <div className={`truncate ${smallText}`}>{about(c) || c.email}</div>
                {c.owes.map((o) => (
                  <div key={o.currency} className="text-sm font-semibold tabular-nums">
                    Owes <Money amount={o.open} currency={o.currency} />
                    {o.late > 0 && (
                      <span className="text-danger-text dark:text-red-300">
                        , <Money amount={o.late} currency={o.currency} /> late
                      </span>
                    )}
                  </div>
                ))}
              </CardListItem>
            ))}
          </CardList>
          <Table className="hidden md:block [&_td.text-end]:whitespace-nowrap">
            <THead>
              <TR>
                <TH className="text-start">Name</TH>
                <TH className="text-start">Phone and email</TH>
                <TH className="text-start max-lg:hidden">Tax number</TH>
                {manages && <TH className="text-end">Owes you</TH>}
              </TR>
            </THead>
            <TBody>
              {data.data.map((c) => (
                <TR key={c.id}>
                  <TD>
                    <RowLink href={`${HOME}/companies/${c.id}`}>{c.name}</RowLink>
                    <div className="text-xs text-text-muted dark:text-zinc-400">{c.kind === "person" ? "Person" : c.legalName && c.legalName !== c.name ? c.legalName : plural(c.people, "person", "people")}</div>
                  </TD>
                  <TD>
                    <span dir="ltr">{c.phone}</span>
                    {c.email && <div className="text-xs text-text-muted dark:text-zinc-400">{c.email}</div>}
                  </TD>
                  <TD className="max-lg:hidden">{c.trn}</TD>
                  {manages && <TD className="text-end">{owes(c)}</TD>}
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
