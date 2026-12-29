"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { buying, dayText, localDay, plural, REQUEST_LABELS, type PriceRequestRow } from "@/lib/buying";
import { useLoad } from "@/lib/useBuying";
import { useOutletFilter } from "@/lib/outlet-context";
import Button from "@/components/ui/Button";
import { CardList, CardListItem } from "@/components/ui/CardList";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/Table";
import CreateButton from "@/components/phone/CreateButton";
import Frame from "@/components/buying/Frame";
import { Chip, ListEmpty, NotSet, RowLink, type Tone } from "@/components/buying/parts";

function RequestChip({ r }: { r: PriceRequestRow }) {
  if (r.status === "sent" && r.answered >= r.asked && r.asked > 0) return <Chip tone="good">Ready to choose</Chip>;
  if (r.status === "sent" && r.answerBy && r.answerBy < localDay()) return <Chip tone="warn">Answer is late</Chip>;
  const tone: Record<PriceRequestRow["status"], Tone> = { draft: "quiet", sent: "warn", ordered: "good", cancelled: "quiet" };
  return <Chip tone={tone[r.status]}>{REQUEST_LABELS[r.status]}</Chip>;
}

export default function RequestsPage() {
  const { selectedOutletId } = useOutletFilter();
  const { data, error, reload } = useLoad(() => buying.requests({ outletId: selectedOutletId }), String(selectedOutletId));
  const rows = data?.requests;
  return (
    <Frame
      title="Price requests"
      branch
      actions={
        <CreateButton label="New price request" href="/buying/requests/new">
          <Link href="/buying/requests/new">
            <Button variant="primary">
              <Plus className="size-4" />
              New price request
            </Button>
          </Link>
        </CreateButton>
      }
    >
      {!rows ? (
        error ? <LoadFailed what="price requests" onRetry={reload} /> : <TableSkeleton rows={4} cols={5} />
      ) : rows.length === 0 ? (
        <ListEmpty title="No price requests yet" text="Ask one or several suppliers for a price, then compare their answers and order from the best." />
      ) : (
        <>
          <CardList>
            {rows.map((r) => (
              <CardListItem key={r.id} href={`/buying/requests/${r.id}`} openLabel={`Open ${r.number}`} actions={<RequestChip r={r} />}>
                <div className="text-[15px] font-semibold text-text-primary dark:text-zinc-100">{r.number}</div>
                <div className="truncate text-sm text-text-muted dark:text-zinc-400">{r.suppliers ?? "No supplier yet"}</div>
                <div className="mt-0.5 text-sm text-text-muted dark:text-zinc-400">
                  {plural(r.items, "item")}, {r.answered} of {plural(r.asked, "answer")}
                  {r.answerBy ? `, by ${dayText(r.answerBy)}` : ""}
                </div>
              </CardListItem>
            ))}
          </CardList>
          <Table stickyFirst className="hidden md:block">
            <THead>
              <TR>
                <TH className="text-start">Number</TH>
                <TH className="text-start">Suppliers</TH>
                <TH className="text-end">Items</TH>
                <TH className="text-end">Answers</TH>
                <TH className="text-start">Answer by</TH>
                <TH className="text-start">Status</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.id}>
                  <TD>
                    <RowLink href={`/buying/requests/${r.id}`}>{r.number}</RowLink>
                  </TD>
                  <TD>{r.suppliers ?? <NotSet />}</TD>
                  <TD className="text-end">{r.items}</TD>
                  <TD className="text-end">
                    {r.answered} of {r.asked}
                  </TD>
                  <TD>{r.answerBy ? dayText(r.answerBy) : <NotSet />}</TD>
                  <TD>
                    <RequestChip r={r} />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </>
      )}
    </Frame>
  );
}
