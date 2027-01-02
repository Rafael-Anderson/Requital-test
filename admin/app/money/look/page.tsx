"use client";

import { useState } from "react";
import Link from "next/link";
import { CircleCheck } from "lucide-react";
import { books, type Look } from "@/lib/books";
import { countText, dayText, newKey } from "@/lib/buying";
import { useAct, useLoad } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import AnswerModal, { type Question } from "@/components/money/AnswerModal";
import FormModal, { need } from "@/components/money/FormModal";
import Frame, { amountOf, HEADING, Hint, LINK, Row, Rows, smallText } from "@/components/money/parts";

// Where the paper behind a line opens.
const paperHref = (source: string, id: number) =>
  ({ order: `/orders/${id}`, supplierbill: `/buying/bills/${id}`, expense: `/money/costs/${id}`, company: `/orders/company/companies/${id}` })[source];
const SMALL = "max-md:min-h-11";

export default function LookPage() {
  const { data, error, reload } = useLoad(books.look, "look");
  const { act, busy } = useAct();
  const [asked, setAsked] = useState<Question | null>(null);
  const [item, setItem] = useState<Look["unknownCosts"][number] | null>(null);
  const run = async (a: () => Promise<unknown>) => {
    if (await act(a, "Done")) reload();
  };
  const checks = data?.check?.items.filter((i) => i.key !== "open") ?? [];
  const clear = data && ![data.problems, data.toSort, data.cashMoves, data.unknownCosts, data.waitingCosts, checks].some((l) => l.length);

  return (
    <Frame title="Needs a look">
      {!data ? (
        error ? <LoadFailed what="this page" onRetry={reload} /> : <TableSkeleton rows={5} cols={2} />
      ) : clear ? (
        <div className="flex items-center gap-4 rounded-[18px] border border-border bg-surface px-5 py-7 dark:border-white/10 dark:bg-zinc-900">
          <CircleCheck className="size-8 shrink-0 text-accent dark:text-brand-mint" aria-hidden="true" />
          <div>
            <p className={HEADING}>Nothing to look at</p>
            <p className={smallText}>{data.check ? `Your books were compared with your shop on ${dayText(data.check.day)}. Everything was the same.` : "Every night your books are compared with your orders, stock, tills and supplier bills. What is different shows up here."}</p>
          </div>
        </div>
      ) : (
        <>
          <Hint>Orders and the till go on as usual while something is listed here. Only the figures wait for your answer.</Hint>
          <div className="space-y-7">
            {data.problems.length > 0 && (
              <Rows title="Not in your books yet" why="Something is missing. Put it right, then press Try again.">
                {data.problems.map((p) => {
                  const href = paperHref(p.source, p.sourceId);
                  return (
                    <Row
                      key={p.id}
                      title={p.paper ?? dayText(p.at)}
                      sub={
                        <>
                          {p.text}{" "}
                          {href && (
                            <Link href={href} className={LINK}>
                              Open it
                            </Link>
                          )}
                        </>
                      }
                      end={
                        <Button size="sm" className={SMALL} disabled={busy} onClick={() => void run(() => books.tryAgain(p.id))}>
                          Try again
                        </Button>
                      }
                    />
                  );
                })}
              </Rows>
            )}
            {(data.toSort.length > 0 || data.cashMoves.length > 0) && (
              <Rows title="Where did this money go?" why="Requital knows the amount, but not what it was for.">
                {data.toSort.map((t) => {
                  const title = t.source === "giftcard" ? "Gift card made by hand" : (t.paper ?? "A payment");
                  return (
                    <Row
                      key={`${t.source}${t.sourceId}`}
                      title={title}
                      sub={t.source === "giftcard" ? "Sold or given away?" : t.direction === "in" ? "Paid, but not how" : "Given back, but not how"}
                      amount={t.amount}
                      currency={data.currency}
                      end={
                        <Button size="sm" className={SMALL} onClick={() => setAsked({ source: t.source, sourceId: t.sourceId, title, amount: t.amount, direction: t.direction })}>
                          Answer
                        </Button>
                      }
                    />
                  );
                })}
                {data.cashMoves.map((m) => (
                  <Row
                    key={m.id}
                    title={m.reason || (m.direction === "in" ? "Put into the till" : "Taken out of the till")}
                    sub={`${m.direction === "in" ? "Put into" : "Taken out of"} the till on ${dayText(m.at)}`}
                    amount={m.amount}
                    currency={data.currency}
                    end={
                      <Button size="sm" className={SMALL} onClick={() => setAsked({ source: "cashmove", sourceId: m.id, title: m.reason || "Cash in the till", amount: m.amount, direction: m.direction === "in" ? "in" : "out" })}>
                        Answer
                      </Button>
                    }
                  />
                ))}
              </Rows>
            )}
            {data.waitingCosts.length > 0 && (
              <Rows title="Repeating costs to confirm" why="Did you pay them? They count after you say yes.">
                {data.waitingCosts.map((e) => (
                  <Row key={e.id} href={`/money/costs/${e.id}`} title={e.description} sub={dayText(e.spentOn)} amount={e.total} currency={e.currency} />
                ))}
              </Rows>
            )}
            {data.unknownCosts.length > 0 && (
              <Rows title="What did these cost you?" why="Without a cost your profit looks higher than it is.">
                {data.unknownCosts.map((c) => (
                  <Row
                    key={c.ingredientId}
                    title={c.name}
                    sub={c.sold ? `${countText(c.sold)} sold without a cost` : "In stock without a cost"}
                    end={
                      <Button size="sm" className={SMALL} onClick={() => setItem(c)}>
                        Add the cost
                      </Button>
                    }
                  />
                ))}
              </Rows>
            )}
            {checks.length > 0 && (
              <Rows title="Not the same as your shop" why={`Compared on ${dayText(data.check!.day)}.`}>
                {checks.map((c, i) => (
                  <Row
                    key={i}
                    title={c.text}
                    end={
                      c.fix === "stock" && c.id ? (
                        <Button size="sm" className={SMALL} disabled={busy} onClick={() => void run(() => books.fixStock(c.id!))}>
                          Use the shop&apos;s number
                        </Button>
                      ) : undefined
                    }
                  />
                ))}
              </Rows>
            )}
          </div>
        </>
      )}
      {asked && <AnswerModal q={asked} currency={data!.currency} onClose={() => setAsked(null)} onDone={reload} />}
      {item && <CostModal item={item} currency={data!.currency} onClose={() => setItem(null)} onDone={reload} />}
    </Frame>
  );
}

function CostModal({ item, currency, onClose, onDone }: { item: Look["unknownCosts"][number]; currency: string; onClose: () => void; onDone: () => void }) {
  const [clientKey] = useState(newKey);
  const [cost, setCost] = useState("");
  return (
    <FormModal
      size="sm"
      title={item.name}
      saveLabel="Save the cost"
      onClose={onClose}
      onDone={onDone}
      save={async () => {
        need(amountOf(cost) >= 0, "Enter a cost, or 0 if it was free.");
        await books.setCost({ clientKey, ingredientId: item.ingredientId, cost: Number(cost) });
        return "Cost saved";
      }}
    >
      <Input label={`Cost of one piece, without VAT (${currency})`} type="number" min={0} step="any" value={cost} onChange={(e) => setCost(e.target.value)} />
      <p className={smallText}>It is used for the pieces sold so far and the ones in stock that have no cost. Your products and supplier prices do not change.</p>
    </FormModal>
  );
}
