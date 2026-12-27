"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { listFailedJobs, retryFailedJob, dismissFailedJob } from "@/lib/api";
import type { FailedJob } from "@/lib/types";
import { Table, THead, TBody, TH, TR, TD } from "@/components/ui/Table";
import { TableSkeleton } from "@/components/ui/Skeleton";
import LoadFailed from "@/components/ui/LoadFailed";
import EmptyState from "@/components/ui/EmptyState";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import { useToast } from "@/components/ui/Toast";
import Tooltip from "@/components/ui/Tooltip";
import { RotateCcw, X } from "lucide-react";

// Rendered by Settings > Diagnostics (it was the /settings/jobs page).
// Minimal ops visibility for the Phase 5 job queue — lists only dead-letter
// (permanently failed, exhausted-retries) jobs. Pending/processing/completed
// jobs aren't shown here; this view exists so an admin can see what's
// actually broken and either retry or dismiss it, not to be a general job
// dashboard.
export default function FailedJobsPanel() {
  const toast = useToast();
  const [jobs, setJobs] = useState<FailedJob[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  // `latest` drops a response a newer refresh has superseded; a failure ends in
  // an error with Try again.
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const mine = ++latest.current;
    listFailedJobs()
      .then((result) => {
        if (mine !== latest.current) return;
        setJobs(result);
        setError(null);
      })
      .catch((err) => {
        if (mine !== latest.current) return;
        setError(err instanceof Error ? err.message : "Failed to load failed jobs");
      });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function handleRetry(job: FailedJob) {
    setBusyId(job.id);
    try {
      await retryFailedJob(job.id);
      setJobs((prev) => prev?.filter((j) => j.id !== job.id) ?? prev);
      toast(`Job #${job.id} queued for retry`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Retry failed", "error");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDismiss(job: FailedJob) {
    setBusyId(job.id);
    try {
      await dismissFailedJob(job.id);
      setJobs((prev) => prev?.filter((j) => j.id !== job.id) ?? prev);
      toast(`Job #${job.id} dismissed`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Dismiss failed", "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <h2 className="text-lg font-bold text-text-primary dark:text-zinc-50">Failed Jobs</h2>
      </div>
      {error && <InlineErrorMessage className="mb-3">{error}</InlineErrorMessage>}

      <Table>
        <THead>
          <tr>
            <TH>Type</TH>
            <TH>Error</TH>
            <TH className="w-24">Attempts</TH>
            <TH className="w-40">Failed At</TH>
            <TH className="w-20">Retry</TH>
            <TH className="w-20">Dismiss</TH>
          </tr>
        </THead>
        <TBody>
          {jobs === null ? (
            error ? (
              <tr>
                <td colSpan={6}>
                  <LoadFailed what="failed jobs" onRetry={refresh} />
                </td>
              </tr>
            ) : (
              <tr>
                <td colSpan={6}>
                  <TableSkeleton rows={6} cols={6} />
                </td>
              </tr>
            )
          ) : jobs.length === 0 && !error ? (
            <tr>
              <td colSpan={6}>
                <EmptyState title="Nothing broken" description="Failed jobs (after retries are exhausted) will show up here." />
              </td>
            </tr>
          ) : (
            jobs.map((j) => (
              <TR key={j.id}>
                <TD className="font-medium">{j.type}</TD>
                <TD className="text-xs text-text-muted max-w-md truncate" title={j.lastError ?? ""}>
                  {j.lastError ?? "-"}
                </TD>
                <TD className="text-text-muted">
                  {j.attempts}/{j.maxAttempts}
                </TD>
                <TD className="text-xs text-text-muted">{new Date(j.updatedAt).toLocaleString()}</TD>
                <TD>
                  <Tooltip label={j.retryable === false ? "This message held a one-time link. Send a new one instead." : "Retry this job now"}>
                    <button
                      onClick={() => handleRetry(j)}
                      disabled={busyId === j.id || j.retryable === false}
                      className="p-1.5 rounded text-text-muted hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      aria-label={`Retry job ${j.id}`}
                    >
                      <RotateCcw className="size-4" />
                    </button>
                  </Tooltip>
                </TD>
                <TD>
                  <Tooltip label="Dismiss without retrying. This cannot be undone." align="end">
                    <button
                      onClick={() => handleDismiss(j)}
                      disabled={busyId === j.id}
                      className="p-1.5 rounded text-text-muted hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      aria-label={`Dismiss job ${j.id}`}
                    >
                      <X className="size-4" />
                    </button>
                  </Tooltip>
                </TD>
              </TR>
            ))
          )}
        </TBody>
      </Table>
    </>
  );
}
