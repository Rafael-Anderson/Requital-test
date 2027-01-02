"use client";

import { books, OWE, type OweKey } from "@/lib/books";
import { dayText } from "@/lib/buying";
import { useBasics, useLoad } from "@/lib/useBuying";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import Frame, { Chip, InkCard, ListEmpty, Row, Rows } from "@/components/money/parts";

const TO_CUSTOMERS: OweKey[] = ["paidAhead", "giftCards", "storeCredit"];
const WHERE: Partial<Record<OweKey, string>> = { staff: "/money/costs?only=staff", loans: "/money/over-time?show=loans", card: "/money/moves", tax: "/money/moves" };

export default function OwePage() {
  const { data, error, reload } = useLoad(books.youOwe, "owe");
  const buying = Boolean(useBasics()?.buyingPlus);
  const list = (title: string, why: string, keys: (k: OweKey) => boolean) => {
    const mine = data!.groups.filter((g) => keys(g.key));
    return (
      mine.length > 0 && (
        <Rows title={title} why={why}>
          {mine.map((g) => (
            <Row key={g.key} title={OWE[g.key].label} sub={g.key === "tax" && Number(g.amount) < 0 ? "You paid more VAT than you took. You can get it back." : OWE[g.key].why} amount={g.amount} currency={data!.currency} href={WHERE[g.key]} />
          ))}
        </Rows>
      )
    );
  };
  return (
    <Frame title="You owe">
      {!data ? (
        error ? <LoadFailed what="this page" onRetry={reload} /> : <TableSkeleton rows={5} cols={3} />
      ) : data.groups.length === 0 ? (
        <ListEmpty title="You owe nothing" text="Supplier bills, VAT, loans and orders that customers paid ahead show up here." />
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[22rem_minmax(0,1fr)]">
          <InkCard title="All you owe" amount={data.total} currency={data.currency}>
            <p className="mt-2 text-sm text-white/80">To customers you owe goods, not money. To everybody else you owe money.</p>
          </InkCard>
          <div className="space-y-6">
            {list("Money you owe", "", (k) => !TO_CUSTOMERS.includes(k))}
            {data.suppliers.length > 0 && (
              <Rows title="By supplier">
                {data.suppliers.map((s) => (
                  <Row
                    key={s.id ?? "none"}
                    href={s.id && buying ? `/buying/bills?supplier=${s.id}` : undefined}
                    title={s.name ?? "From before your books started"}
                    chip={s.nextDue && s.nextDue < data.today && <Chip tone="bad">Late</Chip>}
                    sub={Number(s.amount) < 0 ? "They owe you: a credit to use" : s.nextDue && `Next one due ${dayText(s.nextDue)}`}
                    amount={s.amount}
                    currency={data.currency}
                  />
                ))}
              </Rows>
            )}
            {data.staff.length > 0 && (
              <Rows title="By team member">
                {data.staff.map((s) => (
                  <Row key={s.id ?? "none"} href="/money/costs?only=staff" title={s.name ?? "A team member"} amount={s.amount} currency={data.currency} />
                ))}
              </Rows>
            )}
            {list("Goods you owe to customers", "They paid already. It becomes income when you deliver.", (k) => TO_CUSTOMERS.includes(k))}
          </div>
        </div>
      )}
    </Frame>
  );
}
