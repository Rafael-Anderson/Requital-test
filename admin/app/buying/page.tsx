"use client";

import Link from "next/link";
import { ChevronRight, FilePenLine, FileSearch, Lightbulb, MessageCircleQuestion, PackageCheck, PackageOpen, Plus, ShieldCheck, Truck, type LucideIcon } from "lucide-react";
import { buying, plural, type BuyingOverview } from "@/lib/buying";
import { useLoad } from "@/lib/useBuying";
import { useOutletFilter } from "@/lib/outlet-context";
import { useAuth } from "@/lib/auth-context";
import { canOpen } from "@/lib/access";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import CreateButton from "@/components/phone/CreateButton";
import Frame from "@/components/buying/Frame";
import { HEADING, smallText } from "@/components/buying/parts";

interface Todo {
  icon: LucideIcon;
  count: number;
  text: string;
  why: string;
  href: string;
  urgent?: boolean;
  more?: boolean;
}

function todos(o: BuyingOverview): Todo[] {
  const orders = (n: number, rest: string) => `${plural(n, "order")} ${rest}`;
  return [
    { icon: FileSearch, count: o.needsLook, more: o.needsLookMore, text: `${plural(o.needsLook, "bill")}${o.needsLookMore ? " or more" : ""} to look at`, why: "The quantity or price is not what you ordered.", href: "/buying/bills?show=look", urgent: true },
    { icon: ShieldCheck, count: o.toApprove, text: orders(o.toApprove, o.toApprove === 1 ? "waits for approval" : "wait for approval"), why: "Somebody else has to say yes before it is sent.", href: "/buying/orders?show=approve", urgent: true },
    { icon: Truck, count: o.late, text: orders(o.late, o.late === 1 ? "is late" : "are late"), why: "The expected day has passed.", href: "/buying/orders?show=late", urgent: true },
    { icon: MessageCircleQuestion, count: o.requests.answered, text: `${plural(o.requests.answered, "price request")} with answers`, why: "Compare the prices and choose.", href: "/buying/requests" },
    { icon: FilePenLine, count: o.billDrafts, text: `${plural(o.billDrafts, "bill")} to confirm`, why: "Typed in, but nobody has checked them yet.", href: "/buying/bills?show=draft" },
    { icon: PackageOpen, count: o.receivedNotBilled, text: orders(o.receivedNotBilled, "received without a bill"), why: "Add the bill when it comes.", href: "/buying/orders?show=unbilled" },
    { icon: PackageCheck, count: o.coming, text: orders(o.coming, "on the way"), why: "Receive the goods when they arrive.", href: "/buying/orders?show=coming" },
    { icon: FilePenLine, count: o.drafts, text: orders(o.drafts, "not sent yet"), why: "Finish and send them.", href: "/buying/orders?show=draft" },
  ].filter((t) => t.count > 0);
}

export default function BuyingPage() {
  const { selectedOutletId } = useOutletFilter();
  const { user } = useAuth();
  const { data, error, reload } = useLoad(() => buying.overview(selectedOutletId), String(selectedOutletId));
  const list = data ? todos(data) : [];
  return (
    <Frame
      title="Buying"
      branch
      actions={
        <>
          <Link href="/buying/bills/new" className="max-md:hidden">
            <Button>
              <Plus className="size-4" />
              Add bill
            </Button>
          </Link>
          <CreateButton label="New order" href="/buying/orders/new">
            <Link href="/buying/orders/new">
              <Button variant="primary">
                <Plus className="size-4" />
                New order
              </Button>
            </Link>
          </CreateButton>
        </>
      }
    >
      {!data ? (
        error ? <LoadFailed what="the overview" onRetry={reload} /> : <TableSkeleton rows={5} cols={2} />
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <section className="max-lg:order-2">
            <h2 className={`mb-3 ${HEADING}`}>What to do next</h2>
            {list.length === 0 ? (
              <div className="rounded-[18px] border border-border bg-surface px-5 py-8 dark:border-white/10 dark:bg-zinc-900">
                <p className={HEADING}>Nothing is waiting.</p>
                <p className={`mt-1 ${smallText}`}>Start with a new order, or ask your suppliers for a price first.</p>
              </div>
            ) : (
              <ul className="overflow-hidden rounded-[18px] border border-border bg-surface dark:border-white/10 dark:bg-zinc-900">
                {list.map((t) => (
                  <li key={t.text} className="border-t border-border-light first:border-0 dark:border-white/10">
                    <Link href={t.href} className="flex min-h-16 items-center gap-3.5 px-4 py-3 hover:bg-page dark:hover:bg-white/5">
                      <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${t.urgent ? "bg-warning-bg text-warning-text dark:bg-amber-500/15 dark:text-amber-300" : "bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-brand-mint"}`}>
                        <t.icon className="size-5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-semibold text-text-primary dark:text-zinc-100">{t.text}</span>
                        <span className={smallText}>{t.why}</span>
                      </span>
                      <ChevronRight className="size-5 shrink-0 text-text-faint rtl:rotate-180" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {canOpen(user, "/buying/suggested") && (
              <Link href="/buying/suggested" className="mt-4 flex min-h-14 items-center gap-3.5 rounded-[18px] border border-dashed border-border px-4 py-3 text-sm hover:border-accent dark:border-white/20">
                <Lightbulb className="size-5 shrink-0 text-accent dark:text-brand-mint" aria-hidden="true" />
                <span>
                  <span className="font-semibold text-text-primary dark:text-zinc-100">Not sure what to order?</span> <span className="text-text-muted dark:text-zinc-400">Work it out from what you sold.</span>
                </span>
              </Link>
            )}
          </section>
          <Owed o={data} />
        </div>
      )}
    </Frame>
  );
}

// The one dark card: what the shop owes, one block for each currency.
function Owed({ o }: { o: BuyingOverview }) {
  return (
    <section className="rounded-[18px] bg-[#0A1618] p-5 text-white max-lg:order-1 dark:border dark:border-white/10">
      <h2 className="text-sm font-semibold text-white/70">You owe suppliers</h2>
      {o.owed.length === 0 ? (
        <p className="mt-1 text-lg font-bold">Nothing right now</p>
      ) : (
        <ul className="mt-1 space-y-4">
          {o.owed.map((c) => (
            <li key={c.currency}>
              <p className="text-3xl font-extrabold tracking-[-0.02em] tabular-nums"><Money amount={c.open} currency={c.currency} /></p>
              <dl className="mt-2 space-y-1 text-sm text-white/80">
                {c.overdueCount > 0 && (
                  <div className="flex justify-between gap-3 font-semibold text-[#FFC56B]">
                    <dt>Late, {plural(c.overdueCount, "bill")}</dt>
                    <dd className="tabular-nums"><Money amount={c.overdue} currency={c.currency} /></dd>
                  </div>
                )}
                {c.weekCount > 0 && <div className="flex justify-between gap-3">
                  <dt>Next 7 days, {plural(c.weekCount, "bill")}</dt>
                  <dd className="tabular-nums"><Money amount={c.week} currency={c.currency} /></dd>
                </div>}
                {Number(c.credit) > 0 && (
                  <div className="flex justify-between gap-3">
                    <dt>Credit you can use</dt>
                    <dd className="tabular-nums"><Money amount={c.credit} currency={c.currency} /></dd>
                  </div>
                )}
              </dl>
            </li>
          ))}
        </ul>
      )}
      <Link href="/buying/bills" className="mt-5 inline-flex min-h-11 items-center gap-1 text-sm font-bold text-[#00D2B4] hover:underline">
        See the bills
        <ChevronRight className="size-4 rtl:rotate-180" aria-hidden="true" />
      </Link>
    </section>
  );
}
