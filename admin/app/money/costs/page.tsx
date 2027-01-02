"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { books, type Expense } from "@/lib/books";
import { dayText } from "@/lib/buying";
import { useLoad } from "@/lib/useBuying";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import { TableSkeleton } from "@/components/ui/Skeleton";
import CreateButton from "@/components/phone/CreateButton";
import { CATEGORY_LABELS } from "@/components/money/CostFields";
import Frame, { Chip, ListEmpty, Row, Rows, smallText } from "@/components/money/parts";
import Pages from "@/components/money/Pages";

type Only = "" | "waiting" | "staff";
const SHOW: { value: Only; label: string }[] = [
  { value: "", label: "All" },
  { value: "waiting", label: "To confirm" },
  { value: "staff", label: "Owed to staff" },
];

function CostChip({ e }: { e: Expense }) {
  if (e.voided) return <Chip tone="quiet">Taken back</Chip>;
  if (e.waiting) return <Chip tone="warn">To confirm</Chip>;
  if (e.paidWith === "staff") return e.paidBackOn ? <Chip tone="quiet">Paid back</Chip> : <Chip tone="warn">Owed to {e.staffName ?? "staff"}</Chip>;
  return null;
}

function Costs() {
  const start = useSearchParams().get("only");
  const [only, setOnly] = useState<Only>(start === "waiting" || start === "staff" ? start : "");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad(() => books.expenses({ page, only, search: search.trim() }), `${page}|${only}|${search}`);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <SegmentedToggle
          value={only}
          options={SHOW}
          onChange={(v) => {
            setOnly(v);
            setPage(1);
          }}
        />
        <div className="w-full md:w-64">
          <Input
            label="Search"
            type="search"
            value={search}
            maxLength={100}
            placeholder="Words, who, or a number"
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>
      {!data ? (
        error ? <LoadFailed what="your costs" onRetry={reload} /> : <TableSkeleton rows={5} cols={3} />
      ) : data.items.length === 0 ? (
        only || search ? (
          <ListEmpty title="Nothing here" text="Choose All, or search for something else." />
        ) : (
          <ListEmpty title="No costs yet" text="Take a photo of a receipt and say what it was for. Supplier bills come from Buying by themselves." />
        )
      ) : (
        <>
          <Rows>
            {data.items.map((e) => (
              <Row
                key={e.id}
                href={`/money/costs/${e.id}`}
                title={e.description}
                chip={<CostChip e={e} />}
                sub={[dayText(e.spentOn), CATEGORY_LABELS[e.category] !== e.description && CATEGORY_LABELS[e.category], e.paidTo, e.outletName, e.labelName].filter(Boolean).join(", ")}
                amount={e.total}
                currency={e.currency}
                faded={e.voided}
              />
            ))}
          </Rows>
          {data.sums.length > 0 && (
            <p className={`mt-3 text-end ${smallText}`}>
              Together{" "}
              {data.sums.map((s, i) => (
                <span key={s.currency}>
                  {i > 0 && " and "}
                  <span className="font-bold text-text-primary dark:text-zinc-50">
                    <Money amount={s.total} currency={s.currency} />
                  </span>
                  , of it VAT <Money amount={s.tax} currency={s.currency} />
                </span>
              ))}
            </p>
          )}
          <Pages data={data} onPage={setPage} />
        </>
      )}
    </>
  );
}

export default function CostsPage() {
  return (
    <Frame
      title="Costs"
      actions={
        <CreateButton label="Add a cost" href="/money/costs/new">
          <Link href="/money/costs/new">
            <Button variant="primary">
              <Plus className="size-4" />
              Add a cost
            </Button>
          </Link>
        </CreateButton>
      }
    >
      <Suspense>
        <Costs />
      </Suspense>
    </Frame>
  );
}
