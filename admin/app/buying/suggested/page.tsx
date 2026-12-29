"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Money from "@/components/Money";
import { buying, countText, localDay, plural, plusDays, suggestionText, sumMoney, type Suggestion, type Suggestions } from "@/lib/buying";
import { useAct, useLoad, useStartOutlet } from "@/lib/useBuying";
import { useAuth } from "@/lib/auth-context";
import { useOutletFilter } from "@/lib/outlet-context";
import { formatMoney } from "@/lib/money";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import Select from "@/components/ui/Select";
import { TableSkeleton } from "@/components/ui/Skeleton";
import ActionBar from "@/components/phone/ActionBar";
import Frame, { Hint } from "@/components/buying/Frame";
import { ListEmpty, Rate, smallText } from "@/components/buying/parts";

export default function SuggestedPage() {
  const { user } = useAuth();
  const { outlets } = useOutletFilter();
  const start = useStartOutlet();
  const [outlet, setOutlet] = useState<string | null>(null);
  const [from, setFrom] = useState(plusDays(localDay(), -28));
  const [to, setTo] = useState(plusDays(localDay(), -1));
  const [cover, setCover] = useState("7");
  const branchUser = user?.role === "branch";
  const outletId = outlet ? Number(outlet) : start;
  const ready = (branchUser || outletId) && from && to && from <= to && Number(cover) >= 1;
  const { data, error, reload } = useLoad<Suggestions | null>(() => (ready ? buying.suggest({ outletId: branchUser ? null : outletId, from, to, cover: Math.round(Number(cover)) }) : Promise.resolve(null)), `${outletId}|${from}|${to}|${cover}`);

  return (
    <Frame title="What to order">
      <Hint>Worked out from what you really sold in the days you choose, less what is in stock and on its way. Choose the same week of last year before a busy day. Requital never orders by itself.</Hint>
      <Card className="mb-5">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {!branchUser && (
            <div className="col-span-2 lg:col-span-1">
              <Select label="Branch" value={outletId ? String(outletId) : ""} onChange={(e) => setOutlet(e.target.value)}>
                <option value="">Choose a branch</option>
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <Input label="Sold from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          <Input label="Until" type="date" value={to} min={from} max={localDay()} onChange={(e) => setTo(e.target.value)} />
          <Input label="Enough for (days)" type="number" min={1} max={120} step={1} value={cover} onChange={(e) => setCover(e.target.value)} />
        </div>
      </Card>
      {!ready ? (
        <p className={smallText}>Choose a branch and the days to look at.</p>
      ) : !data ? (
        error ? <LoadFailed what="the suggestions" onRetry={reload} /> : <TableSkeleton rows={5} cols={4} />
      ) : (
        <List key={`${data.outletId}|${data.from}|${data.to}|${data.cover}`} data={data} />
      )}
    </Frame>
  );
}

interface Pick {
  on: boolean;
  supplierId: string;
  quantity: string;
}

function List({ data }: { data: Suggestions }) {
  const router = useRouter();
  const { act, busy, toast } = useAct();
  const [picks, setPicks] = useState<Record<number, Pick>>(() =>
    Object.fromEntries(data.items.map((s) => {
      const first = s.suppliers.find((x) => x.currency);
      return [s.ingredientId, { on: s.quantity > 0 && !!first, supplierId: first ? String(first.supplierId) : "", quantity: String(first ? first.units * first.unitFactor : s.quantity) }];
    })),
  );
  const patch = (id: number, change: Partial<Pick>) => setPicks((p) => ({ ...p, [id]: { ...p[id], ...change } }));
  const needed = data.items.filter((s) => s.quantity > 0);
  const enough = data.items.length - needed.length;
  const supplierOf = (s: Suggestion) => s.suppliers.find((x) => String(x.supplierId) === picks[s.ingredientId]?.supplierId);
  const chosen = needed.filter((s) => picks[s.ingredientId].on && Number(picks[s.ingredientId].quantity) > 0 && supplierOf(s));
  const orders = new Set(chosen.map((s) => `${supplierOf(s)!.supplierId}|${supplierOf(s)!.currency}`)).size;
  const cost = (s: Suggestion) => {
    const x = supplierOf(s);
    return x?.cost != null && x.currency ? { amount: Number(x.cost) * Number(picks[s.ingredientId].quantity || 0), currency: x.currency } : null;
  };
  const sums = [...new Set(chosen.flatMap((s) => cost(s)?.currency ?? []))].map((c) => formatMoney(sumMoney(chosen.flatMap((s) => (cost(s)?.currency === c ? [cost(s)!.amount] : [])), c), c));

  async function make() {
    const lines = chosen.map((s) => ({ ingredientId: s.ingredientId, supplierId: Number(picks[s.ingredientId].supplierId), quantity: Number(picks[s.ingredientId].quantity) }));
    if (lines.some((l) => !Number.isInteger(l.quantity))) return toast("Quantities must be whole numbers.", "error");
    const made = await act(() => buying.orderSuggested({ outletId: data.outletId, lines }), `${plural(orders, "order")} made. Nothing is sent yet.`);
    if (made) router.push(made.orders.length === 1 ? `/buying/orders/${made.orders[0]}` : "/buying/orders");
  }

  if (!data.items.length) return <ListEmpty title="Nothing was sold in these days" text="Choose other days, for example the last four weeks." />;
  if (!needed.length) return <ListEmpty title="You have enough" text={`What you have and what is on its way covers ${plural(data.cover, "day")}.`} />;
  const button = (
    <Button variant="primary" disabled={!chosen.length} loading={busy} onClick={() => void make()}>
      Make {plural(orders, "order")}
    </Button>
  );
  return (
    <>
      <ul className="overflow-hidden rounded-[18px] border border-border bg-surface dark:border-white/10 dark:bg-zinc-900">
        {needed.map((s) => {
          const p = picks[s.ingredientId];
          const x = supplierOf(s);
          const c = cost(s);
          return (
            <li key={s.ingredientId} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 border-t border-border-light px-4 py-4 first:border-0 lg:grid-cols-[auto_minmax(0,1fr)_14rem_8rem_8rem] lg:items-center dark:border-white/10">
              <span className="max-md:-m-2.5 max-md:p-2.5">
                <Checkbox checked={p.on} onChange={() => patch(s.ingredientId, { on: !p.on })} aria-label={`Order ${s.name}`} />
              </span>
              <div className="min-w-0">
                <p className="text-[15px] font-semibold text-text-primary dark:text-zinc-100">{s.name}</p>
                <p className={smallText}>{suggestionText(s)}</p>
              </div>
              <div className="max-lg:col-start-2">
                {s.suppliers.some((y) => y.currency) ? (
                  <Select label="Supplier" value={p.supplierId} onChange={(e) => {
                    const to = s.suppliers.find((y) => String(y.supplierId) === e.target.value);
                    patch(s.ingredientId, { supplierId: e.target.value, ...(to && { quantity: String(to.units * to.unitFactor) }) });
                  }}>
                    {s.suppliers.map((y) => (
                      <option key={y.supplierId} value={y.supplierId} disabled={!y.currency}>
                        {y.supplierName}
                        {y.currency ? "" : " (no price)"}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <p className="text-sm font-medium text-warning-text dark:text-amber-300">No supplier with a price yet.</p>
                )}
              </div>
              <div className="max-lg:col-start-2">
                <Input label={`Order (${s.unit})`} type="number" min={0} step={1} value={p.quantity} onChange={(e) => patch(s.ingredientId, { quantity: e.target.value })} />
              </div>
              <div className="text-sm max-lg:col-start-2 lg:text-end">
                {x?.unitName && Number(p.quantity) > 0 && (
                  <span className="block text-text-muted dark:text-zinc-400">
                    {countText(Math.ceil(Number(p.quantity) / x.unitFactor))} × {x.unitName}
                  </span>
                )}
                {c && <span className="font-semibold tabular-nums"><Money amount={c.amount} currency={c.currency} /></span>}
                {x?.cost != null && x.currency && (
                  <span className="block text-xs text-text-muted dark:text-zinc-400">
                    <Rate amount={x.cost} currency={x.currency} /> each
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {enough > 0 && <p className={`mt-3 ${smallText}`}>{plural(enough, "other item")} sold in these days: you have enough.</p>}
      <div className="mt-5 flex items-center justify-end gap-4 max-md:hidden">
        {sums.length > 0 && <span className="text-sm font-semibold">About {sums.join(" and ")} before tax</span>}
        {button}
      </div>
      <ActionBar desktop="hidden">{button}</ActionBar>
    </>
  );
}
