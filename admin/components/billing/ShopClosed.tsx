"use client";

import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import RequitalLogo from "@/components/brand/RequitalLogo";
import PlanBilling from "@/components/billing/PlanBilling";
import SettingsContentSkeleton, { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { ApiError, billing, downloadExport } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import type { BillingOverview } from "@/lib/billing";
import { SUPPORT_EMAIL } from "@/lib/legal";
import { useIsApp } from "@/lib/useIsApp";

const EXPORTS = [
  { kind: "orders", label: "Orders" },
  { kind: "customers", label: "Customers" },
  { kind: "products", label: "Products" },
  { kind: "newsletter-subscribers", label: "Newsletter list" },
];

// All an admin of an offline shop can open: what is wrong, how to pay or come back, and
// their own data. The phone app says only that the shop is not active.
export default function ShopClosed() {
  const { logout } = useAuth();
  const inApp = useIsApp();
  const toast = useToast();
  const [data, setData] = useState<BillingOverview | "off" | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(
    () =>
      billing
        .overview()
        .then((d) => (setData(d), setFailed(false)))
        .catch((e: unknown) => (e instanceof ApiError && e.code === "billing_off" ? setData("off") : setFailed(true))),
    [],
  );
  useEffect(() => {
    if (!inApp) void load();
  }, [inApp, load]);

  async function save(kind: string) {
    setBusy(kind);
    try {
      await downloadExport(kind);
    } catch {
      toast("Could not download the file. Try again.", "error");
    }
    setBusy(null);
  }

  return (
    <div className="min-h-dvh bg-bg pt-[env(safe-area-inset-top)] dark:bg-zinc-950">
      <header className="flex h-16 items-center justify-between border-b border-border bg-surface px-4 dark:border-white/10 dark:bg-zinc-900 md:px-12">
        <RequitalLogo variant="wordmark-r" className="h-7 w-auto" />
        <Button onClick={() => void logout()} className="max-md:min-h-11">Sign out</Button>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-7 max-md:space-y-4 max-md:py-4">
        <h1 className="text-2xl font-semibold text-text-primary dark:text-zinc-50">{inApp || data === "off" ? "Your shop" : <>Plan &amp; Billing</>}</h1>
        {inApp || data === "off" ? (
          <Card>
            <h2 className="text-lg font-bold text-text-primary dark:text-zinc-50">Your shop is not active</h2>
            <p className="mt-1 text-[15px] text-text-secondary dark:text-zinc-400">
              Your store is offline and nothing is deleted. Write to{" "}
              <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-accent-text underline dark:text-accent">{SUPPORT_EMAIL}</a> and we will help you.
            </p>
          </Card>
        ) : data ? (
          <PlanBilling data={data} reload={load} />
        ) : failed ? (
          <SettingsLoadFailed what="your plan" onRetry={() => { setFailed(false); void load(); }} />
        ) : (
          <SettingsContentSkeleton cards={2} fieldsPerCard={2} />
        )}
        <Card>
          <h2 className="text-lg font-bold text-text-primary dark:text-zinc-50">Download your data</h2>
          <p className="mt-1 text-sm text-text-secondary dark:text-zinc-400">It is yours, whether you stay or leave.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {EXPORTS.map((x) => (
              <Button key={x.kind} onClick={() => save(x.kind)} loading={busy === x.kind} className="py-2.5 max-md:min-h-12">
                <Download className="size-4" aria-hidden="true" /> {x.label}
              </Button>
            ))}
          </div>
        </Card>
      </main>
    </div>
  );
}
