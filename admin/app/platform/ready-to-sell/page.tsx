"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronDown, CircleCheck, CircleMinus, CircleX, ExternalLink, RefreshCw, TriangleAlert } from "lucide-react";
import ShopName from "@/components/platform/ShopName";
import { startImpersonation } from "@/lib/impersonation";
import {
  getReadyShop,
  listReadyShops,
  type ProblemLevel,
  type ReadyShop,
  type ReadyShopReport,
  type ShopProblem,
} from "@/lib/platform-api";

const LEVEL = {
  stop: { word: "Stops sales", some: "stop sales", Icon: CircleX, colour: "text-red-400" },
  lose: { word: "Loses orders", some: "lose orders", Icon: TriangleAlert, colour: "text-amber-400" },
  better: { word: "Could be better", some: "could be better", Icon: CircleMinus, colour: "text-slate-400" },
} as const;
const LEVELS = ["stop", "lose", "better"] as const;

const DAY = 86_400_000;
function ago(iso: string | null, never: string): string {
  if (!iso) return never;
  const days = Math.floor((Date.now() - Date.parse(iso)) / DAY);
  return days < 1 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}
const hostOf = (url: string) => new URL(url).host;
const many = (report: ReadyShopReport, level: ProblemLevel) => report.problems.filter((p) => p.level === level).length;

type State = ReadyShopReport | "failed" | undefined;

// An order entered by staff or sent by a marketplace is an order too, but it does not go
// through the shop's checkout, which is what Health looks at.
function orders(shop: ReadyShop): string {
  if (!shop.lastOrderAt) return "No order yet.";
  const checkout = shop.lastCheckoutAt ? `Last checkout by a shopper ${ago(shop.lastCheckoutAt, "never")}.` : "No shopper has checked out yet.";
  return shop.lastOrderAt === shop.lastCheckoutAt
    ? checkout
    : `${checkout} Last order of any kind ${ago(shop.lastOrderAt, "never")}, entered by staff or from a marketplace.`;
}

// Old template promises a shop still shows, with the shop's name and address.
function StarterPromises({ shops, reports }: { shops: ReadyShop[]; reports: Record<number, State> }) {
  const found = shops.flatMap((s) => {
    const r = reports[s.id];
    const texts = typeof r === "object" ? r.problems.find((p) => p.key === "starter_claims")?.examples : undefined;
    return texts?.length ? [{ shop: s, texts }] : [];
  });
  if (!found.length) return null;
  return (
    <section aria-labelledby="promises" className="rounded-2xl border border-slate-800 bg-platform-surface px-4 py-4 md:px-5">
      <h2 id="promises" className="text-base font-bold text-slate-100">
        Shops that still show promises from an old template
      </h2>
      <p className="mt-1 text-sm text-slate-400">
        Nobody checked these with the owner. Each owner can edit or remove them with one tap on their Theme page.
      </p>
      <ul className="mt-3 divide-y divide-slate-800">
        {found.map(({ shop, texts }) => (
          <li key={shop.id} className="py-3 last:pb-0">
            <ShopName id={shop.id} name={shop.name} address={hostOf(shop.address)} />
            <p className="mt-1 text-sm text-slate-300 [overflow-wrap:anywhere]">{texts.map((t) => `"${t}"`).join(", ")}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

// The worst shop first; one that is still being looked at keeps its place at the end.
function order(shops: ReadyShop[], reports: Record<number, State>): ReadyShop[] {
  const weight = (s: ReadyShop) => {
    const r = reports[s.id];
    return typeof r === "object" ? many(r, "stop") * 10_000 + many(r, "lose") * 100 + many(r, "better") : -1;
  };
  return [...shops].sort((a, b) => Number(b.open) - Number(a.open) || weight(b) - weight(a) || a.id - b.id);
}

function Problem({ problem, onOpen }: { problem: ShopProblem; onOpen: (screen: string) => void }) {
  const { word, Icon, colour } = LEVEL[problem.level];
  return (
    <li className="flex flex-col gap-3 border-t border-slate-800 py-4 md:flex-row md:items-start md:justify-between md:gap-6">
      <div className="flex min-w-0 gap-3">
        <Icon aria-hidden className={`mt-0.5 h-5 w-5 shrink-0 ${colour}`} />
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-slate-100">
            <span className="sr-only">{word}: </span>
            {problem.title}
          </p>
          <p className="mt-0.5 text-sm text-slate-400">{problem.detail}</p>
          {problem.examples && problem.examples.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 text-sm text-slate-300">
              {problem.examples.map((e) => (
                <li key={e} className="break-words">
                  {e}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {problem.screen && (
        <button
          type="button"
          onClick={() => onOpen(problem.screen!)}
          aria-label={`Open the screen for: ${problem.title}`}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-700 px-4 text-sm font-semibold text-slate-200 hover:bg-slate-800"
        >
          Open the screen
          <ArrowRight aria-hidden className="h-4 w-4" />
        </button>
      )}
    </li>
  );
}

function Counts({ report }: { report: State }) {
  if (report === undefined) return <span className="text-sm text-slate-400">Looking...</span>;
  if (report === "failed") return <span className="text-sm text-red-300">Could not be looked at</span>;
  if (!report.problems.length)
    return (
      <span className="flex items-center gap-1.5 text-sm font-semibold text-emerald-400">
        <CircleCheck aria-hidden className="h-5 w-5" />
        Nothing found
      </span>
    );
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {LEVELS.map((level) => {
        const n = many(report, level);
        const { word, some, Icon, colour } = LEVEL[level];
        return n ? (
          <span key={level} className="flex items-center gap-1.5 text-slate-200">
            <Icon aria-hidden className={`h-4 w-4 ${colour}`} />
            {n} {n === 1 ? word.toLowerCase() : some}
          </span>
        ) : null;
      })}
    </span>
  );
}

function ShopCard({ shop, report, busy, onAgain }: { shop: ReadyShop; report: State; busy: boolean; onAgain: () => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const full = typeof report === "object" ? report : null;
  const go = async (screen: string) => {
    setNote(null);
    try {
      await startImpersonation(shop.id, screen);
    } catch {
      setNote("The shop could not be opened. Try again.");
    }
  };
  const panel = `shop-${shop.id}`;
  return (
    <li className="rounded-2xl border border-slate-800 bg-platform-surface">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-start justify-between gap-4 rounded-2xl px-4 py-4 text-start hover:bg-slate-800/40 md:px-5"
        >
          <span className="min-w-0 space-y-1.5">
            <span className="flex flex-wrap items-baseline gap-x-3">
              <span className="break-words text-base font-bold text-slate-100">{shop.name}</span>
              <span className="break-all text-sm font-normal text-slate-300">{hostOf(shop.address)}</span>
              {!shop.open && <span className="text-sm text-slate-400">{shop.suspended ? "Suspended" : "Not open yet"}</span>}
            </span>
            <span className="block">
              <Counts report={report} />
            </span>
            <span className="block text-sm font-normal text-slate-400">
              {orders(shop)} Last sign-in {ago(shop.lastLoginAt, "never")}.
            </span>
          </span>
          <ChevronDown
            aria-hidden
            className={`mt-1 h-5 w-5 shrink-0 text-slate-400 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
          />
        </button>
      </h2>
      {open && (
        <div id={panel} className="px-4 pb-4 md:px-5">
          {full && (
            <ul>
              {full.problems.map((p) => (
                <Problem key={`${p.key}-${p.title}`} problem={p} onOpen={go} />
              ))}
            </ul>
          )}
          {full && full.problems.length === 0 && (
            <p className="border-t border-slate-800 py-4 text-sm text-slate-300">
              A shopper can order and somebody will hear about it.
            </p>
          )}
          {full?.notChecked.map((n) => (
            <p key={n} className="py-1 text-sm text-slate-400">
              {n}
            </p>
          ))}
          {note && (
            <p role="alert" className="py-1 text-sm text-red-300">
              {note}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3 border-t border-slate-800 pt-4">
            <button
              type="button"
              onClick={onAgain}
              disabled={busy}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-700 px-4 text-sm font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-60"
            >
              <RefreshCw aria-hidden className={`h-4 w-4 ${busy ? "animate-spin motion-reduce:animate-none" : ""}`} />
              {busy ? "Looking..." : "Look again"}
            </button>
            <a
              href={shop.address}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-platform-accent"
            >
              See the shop
              <ExternalLink aria-hidden className="h-4 w-4" />
            </a>
            <Link href={`/platform/shops/${shop.id}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-platform-accent">
              Shop details
            </Link>
          </div>
        </div>
      )}
    </li>
  );
}

export default function ReadyToSellPage() {
  const [shops, setShops] = useState<ReadyShop[] | null>(null);
  const [reports, setReports] = useState<Record<number, State>>({});
  const [busy, setBusy] = useState<number[]>([]);
  const [failed, setFailed] = useState(false);
  const gone = useRef(false);

  const look = useCallback(async (id: number, again: boolean) => {
    setBusy((b) => [...b, id]);
    let answer: State;
    try {
      answer = await getReadyShop(id, again);
    } catch {
      answer = "failed";
    }
    if (gone.current) return;
    setReports((r) => ({ ...r, [id]: answer }));
    setBusy((b) => b.filter((x) => x !== id));
  }, []);

  const load = useCallback(async () => {
    try {
      const found = await listReadyShops();
      if (gone.current) return;
      setShops(found);
      setFailed(false);
      // Two at a time: every shop is a few dozen questions to the server.
      const queue = [...found].sort((a, b) => Number(b.open) - Number(a.open)).map((s) => s.id);
      const work = async () => {
        for (let id = queue.shift(); id !== undefined && !gone.current; id = queue.shift()) await look(id, false);
      };
      await Promise.all([work(), work()]);
    } catch {
      if (!gone.current) setFailed(true);
    }
  }, [look]);

  useEffect(() => {
    gone.current = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first load
    void load();
    return () => {
      gone.current = true;
    };
  }, [load]);

  const done = shops?.filter((s) => reports[s.id] !== undefined).length ?? 0;
  const stopped = shops?.filter((s) => {
    const r = reports[s.id];
    return s.open && typeof r === "object" && many(r, "stop") > 0;
  }).length;

  return (
    <div className="mx-auto w-full space-y-5 lg:w-2/3">
      <div>
        <h1 className="text-xl font-bold text-slate-100">Ready to sell</h1>
        <p className="mt-1 text-sm text-slate-400">
          What stops each shop from taking and delivering an order today, worst first. Looking changes nothing in a shop.
        </p>
      </div>

      {failed && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          The list of shops did not load.
          <button type="button" onClick={() => void load()} className="min-h-11 rounded-xl border border-red-500/40 px-4 font-semibold">
            Try again
          </button>
        </div>
      )}

      {!shops && !failed && (
        <div aria-busy="true" aria-label="Loading" className="h-96 animate-pulse rounded-2xl bg-platform-surface motion-reduce:animate-none" />
      )}

      {shops?.length === 0 && <p className="text-sm text-slate-400">There are no shops yet.</p>}

      {shops && shops.length > 0 && (
        <>
          <p role="status" className="text-sm text-slate-300">
            {done < shops.length
              ? `Looked at ${done} of ${shops.length} shops.`
              : stopped
                ? `${stopped} open ${stopped === 1 ? "shop" : "shops"} cannot take an order.`
                : shops.some((s) => reports[s.id] === "failed")
                  ? "Some shops could not be looked at."
                  : "Nothing found that stops an open shop from taking an order."}
          </p>
          <StarterPromises shops={shops} reports={reports} />
          <ul className="space-y-3">
            {order(shops, reports).map((s) => (
              <ShopCard key={s.id} shop={s} report={reports[s.id]} busy={busy.includes(s.id)} onAgain={() => void look(s.id, true)} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
