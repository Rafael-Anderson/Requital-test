"use client";

import { useCallback, useEffect, useState } from "react";
import { CircleCheck, CircleHelp, CircleX, RefreshCw } from "lucide-react";
import { getHealthReport, sendHealthTestEmail, type HealthPart, type HealthReport } from "@/lib/platform-api";

const REFRESH_MS = 60_000;

const time = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function lasted(from: string, to: string): string {
  const minutes = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 60_000));
  return minutes < 90 ? `${minutes} minutes` : `${Math.round(minutes / 60)} hours`;
}

// Green, red, or grey when it could not be looked at. The word is always there too, so
// the colour is never the only sign.
function Sign({ ok, sign }: { ok: boolean | null; sign?: string }) {
  const [Icon, colour, word] =
    ok === null
      ? ([CircleHelp, "text-slate-400", sign ?? "Not checked"] as const)
      : ok
        ? ([CircleCheck, "text-emerald-400", "OK"] as const)
        : ([CircleX, "text-red-400", "Problem"] as const);
  return (
    <span className={`flex shrink-0 items-center gap-1.5 text-sm font-semibold ${colour}`}>
      <Icon aria-hidden className="h-5 w-5" />
      {word}
    </span>
  );
}

function PartRow({ part }: { part: HealthPart }) {
  return (
    <li className="flex items-start justify-between gap-4 border-t border-slate-800 px-4 py-3.5 first:border-t-0 md:px-5">
      <div className="min-w-0">
        <p className="text-[15px] font-semibold text-slate-100">{part.label}</p>
        <p className="mt-0.5 text-sm text-slate-400">{part.text}</p>
        {part.since && <p className="mt-0.5 text-sm text-red-300">Since {time(part.since)}</p>}
      </div>
      <Sign ok={part.ok} sign={part.sign} />
    </li>
  );
}

export default function PlatformHealthPage() {
  const [report, setReport] = useState<HealthReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testNote, setTestNote] = useState<string | null>(null);

  const load = useCallback(async (again: boolean) => {
    try {
      setReport(await getHealthReport(again));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first load
    void load(false);
    const timer = setInterval(() => void load(false), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const checkAgain = async () => {
    setBusy(true);
    await load(true);
    setBusy(false);
  };

  const sendTest = async () => {
    setTestNote("Sending...");
    try {
      const { sent } = await sendHealthTestEmail();
      setTestNote(sent ? "Sent. Look in your inbox, and in spam." : "It could not be sent. Check the email key in Settings.");
    } catch {
      setTestNote("It could not be sent. Try again in a minute.");
    }
  };

  const problems = report?.parts.filter((p) => p.ok === false) ?? [];
  const button =
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-700 px-4 text-sm font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-60";

  return (
    <div className="mx-auto w-full space-y-5 lg:w-2/3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-100">Health</h1>
          <p className="mt-1 text-sm text-slate-400">
            How every part of Requital is doing. It is looked at every five minutes.
          </p>
        </div>
        <button type="button" onClick={checkAgain} disabled={busy || !report} className={button}>
          <RefreshCw aria-hidden className={`h-4 w-4 ${busy ? "animate-spin motion-reduce:animate-none" : ""}`} />
          {busy ? "Checking..." : "Check now"}
        </button>
      </div>

      {failed && (
        <p role="alert" className="rounded-2xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          The server did not answer, so this page may be out of date. If it stays like this, the API is down.
        </p>
      )}

      {!report && !failed && (
        <div aria-busy="true" aria-label="Loading" className="h-96 animate-pulse rounded-2xl bg-platform-surface motion-reduce:animate-none" />
      )}

      {report && (
        <>
          <div
            role="status"
            className={`flex items-center gap-3 rounded-2xl border px-4 py-4 md:px-5 ${
              problems.length ? "border-red-500/40 bg-red-500/10" : "border-emerald-500/30 bg-emerald-500/10"
            }`}
          >
            {problems.length ? (
              <CircleX aria-hidden className="h-7 w-7 shrink-0 text-red-400" />
            ) : (
              <CircleCheck aria-hidden className="h-7 w-7 shrink-0 text-emerald-400" />
            )}
            <div className="min-w-0">
              <p className="text-base font-bold text-slate-100">
                {problems.length === 0
                  ? "Everything is working"
                  : `${problems.length} ${problems.length === 1 ? "part needs" : "parts need"} you: ${problems.map((p) => p.label).join(", ")}`}
              </p>
              <p className="text-sm text-slate-400">Last looked {time(report.checkedAt)}</p>
            </div>
          </div>

          <ul className="overflow-hidden rounded-2xl border border-slate-800 bg-platform-surface">
            {/* Problems first. */}
            {[...problems, ...report.parts.filter((p) => p.ok !== false)].map((p) => (
              <PartRow key={p.part} part={p} />
            ))}
          </ul>

          <section className="rounded-2xl border border-slate-800 bg-platform-surface px-4 py-4 md:px-5">
            <h2 className="text-base font-bold text-slate-100">Emails when something breaks</h2>
            <p className="mt-1 break-words text-sm text-slate-400">
              {report.emailsTo.length
                ? `One email when a problem starts and one when it is over, to ${report.emailsTo.join(", ")}.`
                : "There is nobody to write to."}{" "}
              Change who gets them in Settings, under Problem emails.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button type="button" onClick={sendTest} disabled={testNote === "Sending..."} className={button}>
                Send a test email
              </button>
              {testNote && (
                <p role="status" className="text-sm text-slate-300">
                  {testNote}
                </p>
              )}
            </div>
          </section>

          <section>
            <h2 className="text-base font-bold text-slate-100">Past problems</h2>
            {report.incidents.length === 0 ? (
              <p className="mt-1 text-sm text-slate-400">None yet.</p>
            ) : (
              <ul className="mt-2 overflow-hidden rounded-2xl border border-slate-800 bg-platform-surface">
                {report.incidents.map((i) => (
                  <li key={i.id} className="border-t border-slate-800 px-4 py-3 first:border-t-0 md:px-5">
                    <p className="text-sm font-semibold text-slate-100">{i.title}</p>
                    <p className="text-sm text-slate-400">{i.detail}</p>
                    <p className="mt-0.5 text-sm text-slate-400">
                      {time(i.startedAt)}, {i.endedAt ? `lasted ${lasted(i.startedAt, i.endedAt)}` : "still open"}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
