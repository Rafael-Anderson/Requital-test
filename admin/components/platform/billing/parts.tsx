import type { ReactNode } from "react";
import type { BillingState } from "@/lib/platform-api";

export const STATE: Record<BillingState, { label: string; tone: string }> = {
  trial: { label: "On trial", tone: "bg-sky-500/15 text-sky-300 border-sky-500/30" },
  paying: { label: "Paying", tone: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30" },
  late: { label: "Late", tone: "bg-amber-500/15 text-amber-400 border-amber-500/30" },
  offline: { label: "Offline", tone: "bg-red-500/15 text-red-400 border-red-500/30" },
  cancelled: { label: "Cancelled", tone: "bg-slate-700/40 text-slate-300 border-slate-600" },
  free: { label: "Free from us", tone: "bg-slate-700/40 text-slate-300 border-slate-600" },
  legacy: { label: "Free, legacy", tone: "bg-slate-700/40 text-slate-300 border-slate-600" },
};
export const STATES = Object.keys(STATE) as BillingState[];

export const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
export const failure = (e: unknown) => (e instanceof Error ? e.message : "That did not work. Try again.");

export function Panel({ title, note, action, children }: { title: string; note?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-800 bg-platform-surface p-6 max-md:p-4">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-slate-200 max-md:text-base">{title}</h2>
          {note && <p className="mt-1 text-xs text-slate-400 max-md:text-sm">{note}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function StateTag({ state }: { state: BillingState }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold ${STATE[state].tone}`}>
      {STATE[state].label}
    </span>
  );
}

export const Loading = () => (
  <div role="status" className="text-sm text-slate-400">
    Loading...
  </div>
);
