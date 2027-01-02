"use client";

import { useState } from "react";
import { books, placeText } from "@/lib/books";
import { dayText } from "@/lib/buying";
import { useLoad } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import MoveModal from "@/components/money/MoveModal";
import Frame, { InkCard, ListEmpty, Row, Rows } from "@/components/money/parts";

export default function OwedPage() {
  const { data, error, reload } = useLoad(books.owedToYou, "owed");
  const [arrived, setArrived] = useState<string | null>(null);
  // Who can send a payout: the same list as on Money moved.
  const { data: moves } = useLoad(() => books.moves({}), "moves");
  const nothing = data && !data.orders.length && !data.companies.length && !Number(data.earlier) && !data.onTheWay.length;
  return (
    <Frame title="You are owed">
      {!data ? (
        error ? <LoadFailed what="this page" onRetry={reload} /> : <TableSkeleton rows={5} cols={3} />
      ) : nothing ? (
        <ListEmpty title="Nobody owes you anything" text="Orders you delivered before they were paid, company invoices and payouts on the way show up here." />
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[22rem_minmax(0,1fr)]">
          <InkCard title="Customers owe you" amount={data.total} currency={data.currency}>
            <p className="mt-2 text-sm text-white/80">For what was delivered and not paid. It counts as income already, but it is not money yet.</p>
          </InkCard>
          <div className="space-y-6">
            {data.orders.length > 0 && (
              <Rows title="Orders delivered, not paid" why="The oldest first.">
                {data.orders.map((o) => (
                  <Row key={o.id} href={`/orders/${o.id}`} title={`#${o.number} ${o.name}`} sub={`Since ${dayText(o.since)}${o.reason ? `. ${o.reason}` : ""}`} amount={o.amount} currency={data.currency} />
                ))}
              </Rows>
            )}
            {data.companies.length > 0 && (
              <Rows title="Companies">
                {data.companies.map((w) => (
                  <Row key={w.id} href={w.id ? `/orders/company/companies/${w.id}` : undefined} title={w.name ?? "A company"} amount={w.amount} currency={data.currency} />
                ))}
              </Rows>
            )}
            {Number(data.earlier) !== 0 && (
              <Rows title="From before your books started">
                <Row title="Typed when you started, less what came in since" amount={data.earlier} currency={data.currency} />
              </Rows>
            )}
            {data.onTheWay.length > 0 && (
              <Rows title="On the way to your bank" why="Customers have paid. The card company or the app still has the money.">
                {data.onTheWay.map((w) => (
                  <Row
                    key={`${w.kind}${w.name}`}
                    title={w.name ? placeText(w.name) : w.kind === "card" ? "Cards and online" : "Delivery apps"}
                    amount={w.amount}
                    currency={data.currency}
                    end={
                      w.name && Number(w.amount) > 0 ? (
                        <Button size="sm" className="max-md:min-h-11" onClick={() => setArrived(w.name)}>
                          It arrived
                        </Button>
                      ) : undefined
                    }
                  />
                ))}
              </Rows>
            )}
          </div>
        </div>
      )}
      {arrived && moves && <MoveModal start={{ kind: "payout", from: arrived }} who={moves.from} onClose={() => setArrived(null)} onDone={reload} />}
    </Frame>
  );
}
