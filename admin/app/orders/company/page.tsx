"use client";

import Link from "next/link";
import { ChevronRight, MessageCircleQuestion, Plus, ReceiptText, Repeat, TriangleAlert, type LucideIcon } from "lucide-react";
import { dayText, plural, plusDays } from "@/lib/buying";
import { HOME, sales, type CompanyOverview } from "@/lib/company-sales";
import { useLoad } from "@/lib/useBuying";
import { canOpen } from "@/lib/access";
import { useAuth } from "@/lib/auth-context";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import CreateButton from "@/components/phone/CreateButton";
import Frame from "@/components/company/Frame";
import { HEADING, QuoteChip, smallText } from "@/components/company/parts";

const CARD = "overflow-hidden rounded-[18px] border border-border bg-surface dark:border-white/10 dark:bg-zinc-900";

export default function CompanySalesPage() {
  const { data, error, reload } = useLoad(sales.overview, "overview");
  return (
    <Frame
      title="Company sales"
      actions={
        <CreateButton label="New quote" href={`${HOME}/quotes/new`}>
          <Link href={`${HOME}/quotes/new`}>
            <Button variant="primary">
              <Plus className="size-4" />
              New quote
            </Button>
          </Link>
        </CreateButton>
      }
    >
      {!data ? error ? <LoadFailed what="the overview" onRetry={reload} /> : <TableSkeleton rows={5} cols={2} /> : <Overview o={data} />}
    </Frame>
  );
}

function Overview({ o }: { o: CompanyOverview }) {
  const { user } = useAuth();
  const soon = plusDays(o.today, 3);
  const waiting = o.questions.length + o.problems.length + (o.waitingRuns ? 1 : 0);
  return (
    <div className={`grid grid-cols-1 items-start gap-5 ${o.money ? "lg:grid-cols-[minmax(0,1fr)_22rem]" : ""}`}>
      <div className="space-y-6 max-lg:order-2">
        <section>
          <h2 className={`mb-3 ${HEADING}`}>What to do next</h2>
          {waiting === 0 ? (
            <div className={`${CARD} px-5 py-8`}>
              <p className={HEADING}>Nothing is waiting.</p>
              <p className={`mt-1 ${smallText}`}>Send a quote, and what the customer asks or answers shows here.</p>
            </div>
          ) : (
            <ul className={CARD}>
              {o.problems.map((q) => (
                <Todo key={`p${q.id}`} icon={TriangleAlert} urgent href={`${HOME}/quotes/${q.id}`} text={`${q.companyName} said yes, but there is no order yet`} why={q.problem ?? `Open ${q.number} and make the order.`} />
              ))}
              {o.questions.map((q) => (
                <Todo key={`q${q.id}`} icon={MessageCircleQuestion} urgent href={`${HOME}/quotes/${q.id}`} text={`${q.companyName} asks about ${q.number}`} why={q.text} />
              ))}
              {o.waitingRuns > 0 && <Todo icon={Repeat} href={`${HOME}/repeating`} text={`${plural(o.waitingRuns, "repeating order")} to confirm`} why="Nothing is made or delivered until you say yes." />}
            </ul>
          )}
        </section>
        <section>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className={HEADING}>Quotes waiting for an answer</h2>
            <Link href={`${HOME}/quotes`} className="inline-flex items-center text-sm font-semibold text-accent-text max-md:min-h-11 hover:underline dark:text-brand-mint">
              All quotes
            </Link>
          </div>
          {o.quotes.length === 0 ? (
            <p className={`${CARD} px-5 py-6 ${smallText}`}>No quote is with a customer right now.</p>
          ) : (
            <ul className={CARD}>
              {o.quotes.map((q) => (
                <li key={q.id} className="border-t border-border-light first:border-0 dark:border-white/10">
                  <Link href={`${HOME}/quotes/${q.id}`} className="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-page dark:hover:bg-white/5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold text-text-primary dark:text-zinc-100">{q.companyName}</span>
                      <span className={`block truncate ${smallText}`}>{q.title ?? q.number}</span>
                      <span className={q.validUntil <= soon ? "block text-sm font-semibold text-warning-text dark:text-amber-300" : `block ${smallText}`}>
                        {q.validUntil === o.today ? "Last day today" : `Until ${dayText(q.validUntil)}`}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1.5">
                      <span className="font-bold tabular-nums text-text-primary dark:text-zinc-100">
                        <Money amount={q.total} currency={q.currency} />
                      </span>
                      <QuoteChip q={{ state: q.state, isChanged: false }} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      {o.money && (
        <div className="space-y-4 max-lg:order-1">
          <Owed money={o.money} />
          {canOpen(user, `${HOME}/invoices/new`) && (
            <Link href={`${HOME}/invoices/new`} className="flex min-h-14 items-center gap-3.5 rounded-[18px] border border-dashed border-border px-4 py-3 text-sm max-lg:hidden hover:border-accent dark:border-white/20">
              <ReceiptText className="size-5 shrink-0 text-accent dark:text-brand-mint" aria-hidden="true" />
              <span>
                <span className="font-semibold text-text-primary dark:text-zinc-100">Make an invoice</span> <span className="text-text-muted dark:text-zinc-400">from one or several orders.</span>
              </span>
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

function Todo({ icon: Icon, text, why, href, urgent = false }: { icon: LucideIcon; text: string; why: string; href: string; urgent?: boolean }) {
  return (
    <li className="border-t border-border-light first:border-0 dark:border-white/10">
      <Link href={href} className="flex min-h-16 items-center gap-3.5 px-4 py-3 hover:bg-page dark:hover:bg-white/5">
        <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${urgent ? "bg-warning-bg text-warning-text dark:bg-amber-500/15 dark:text-amber-300" : "bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-brand-mint"}`}>
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-text-primary dark:text-zinc-100">{text}</span>
          <span className={`line-clamp-2 ${smallText}`}>{why}</span>
        </span>
        <ChevronRight className="size-5 shrink-0 text-text-faint rtl:rotate-180" aria-hidden="true" />
      </Link>
    </li>
  );
}

// The one dark card: what companies owe the shop, one block for each currency.
function Owed({ money }: { money: NonNullable<CompanyOverview["money"]> }) {
  const some = money.currencies.filter((c) => c.owed > 0 || c.unused > 0);
  return (
    <section className="rounded-[18px] bg-[#0A1618] p-5 text-white dark:border dark:border-white/10">
      <h2 className="text-sm font-semibold text-white/70">Companies owe you</h2>
      {some.length === 0 ? (
        <p className="mt-1 text-lg font-bold">Nothing right now</p>
      ) : (
        <ul className="mt-1 space-y-4">
          {some.map((c) => (
            <li key={c.currency}>
              <p className="text-3xl font-extrabold tracking-[-0.02em] tabular-nums">
                <Money amount={c.owed} currency={c.currency} />
              </p>
              <dl className="mt-2 space-y-1 text-sm text-white/80">
                {c.late > 0 && (
                  <div className="flex justify-between gap-3 font-semibold text-[#FFC56B]">
                    <dt>Of that, late</dt>
                    <dd className="tabular-nums">
                      <Money amount={c.late} currency={c.currency} />
                    </dd>
                  </div>
                )}
                {c.unused > 0 && (
                  <div className="flex justify-between gap-3">
                    <dt>Paid, not on an invoice yet</dt>
                    <dd className="tabular-nums">
                      <Money amount={c.unused} currency={c.currency} />
                    </dd>
                  </div>
                )}
              </dl>
            </li>
          ))}
        </ul>
      )}
      <Link href={`${HOME}/owed`} className="mt-5 inline-flex min-h-11 items-center gap-1 text-sm font-bold text-[#00D2B4] hover:underline">
        See who owes you
        <ChevronRight className="size-4 rtl:rotate-180" aria-hidden="true" />
      </Link>
    </section>
  );
}
