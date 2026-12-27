import Card from "@/components/ui/Card";
import type { BillingOverview } from "@/lib/billing";

const month = (period: string) =>
  new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${period}-01T00:00:00Z`));

export default function OrdersThisMonth({ usage }: { usage: BillingOverview["usage"] }) {
  const { used, guide, percent } = usage;
  const share = Math.min(percent ?? 0, 100);
  return (
    <Card>
      <h2 className="text-lg font-bold text-text-primary dark:text-zinc-50">Orders in {month(usage.period)}</h2>
      <p className="mt-3 text-2xl font-semibold tabular-nums text-text-primary dark:text-zinc-50">
        {used.toLocaleString("en")}
        {guide !== null && <span className="text-base font-normal text-text-secondary dark:text-zinc-400"> of about {guide.toLocaleString("en")}</span>}
      </p>
      {guide !== null && (
        <div
          role="progressbar"
          aria-label="Orders this month"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={share}
          className="mt-3 h-2 w-full overflow-hidden rounded-full bg-neutral-chip-bg dark:bg-zinc-800"
        >
          <div className="h-full rounded-full bg-accent" style={{ width: `${share}%` }} />
        </div>
      )}
      <p className="mt-3 text-sm text-text-secondary dark:text-zinc-400">
        {guide === null
          ? "Cancelled orders are not counted."
          : used >= guide
            ? "You have more orders than your plan is meant for. Nothing is blocked. A bigger plan may suit you better."
            : "This is a guide, not a limit. Orders are never blocked. Cancelled orders are not counted."}
      </p>
    </Card>
  );
}
