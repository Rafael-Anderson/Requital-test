export interface DateRange {
  from: string;
  to: string;
}

// Days are the shop's own, like the server counts them (DashboardService.resolveRange),
// not the browser's or UTC's: "today" must be the same day in both places.
const DEFAULT_TIMEZONE = "Asia/Dubai";

function toDateKey(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

export function defaultDateRange(days = 30, timeZone = DEFAULT_TIMEZONE): DateRange {
  const to = toDateKey(new Date(), timeZone);
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - (days - 1) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return { from, to };
}

const dateInputClass =
  "h-9 min-w-0 rounded-[10px] border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 px-3 text-[13.5px] font-semibold outline-none cursor-pointer transition-shadow focus:border-accent focus:ring-[3px] focus:ring-accent/20";

export default function DateRangePicker({
  value,
  onChange,
  timeZone = DEFAULT_TIMEZONE,
}: {
  value: DateRange;
  onChange: (range: DateRange) => void;
  timeZone?: string;
}) {
  const today = toDateKey(new Date(), timeZone);
  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-md:grid max-md:w-full max-md:grid-cols-[1fr_auto_1fr] max-[374px]:grid-cols-1">
      <input
        type="date"
        value={value.from}
        max={value.to}
        onChange={(e) => onChange({ ...value, from: e.target.value })}
        className={dateInputClass}
      />
      <span className="text-zinc-400 text-sm max-[374px]:sr-only">to</span>
      <input
        type="date"
        value={value.to}
        min={value.from}
        max={today}
        onChange={(e) => onChange({ ...value, to: e.target.value })}
        className={dateInputClass}
      />
    </div>
  );
}
