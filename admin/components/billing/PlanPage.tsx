"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import CurrentPlan from "@/components/billing/CurrentPlan";
import PlanBilling from "@/components/billing/PlanBilling";
import OrdersThisMonth from "@/components/billing/OrdersThisMonth";
import SettingsContentSkeleton, { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";
import PageShell from "@/components/ui/PageShell";
import PageTitle from "@/components/ui/PageTitle";
import { ApiError, billing } from "@/lib/api";
import type { BillingOverview } from "@/lib/billing";
import { isApp } from "@/lib/native";

// Settings > Business > Plan & Billing. While Requital does not charge (the switch is
// off) this is the plain page it always was.
export default function PlanPage() {
  const [data, setData] = useState<BillingOverview | "off" | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);
  const load = useCallback(() => {
    const mine = ++latest.current;
    return billing
      .overview()
      .then((d) => {
        if (mine !== latest.current) return;
        setData(d);
        setFailed(false);
      })
      .catch((e: unknown) => {
        if (mine !== latest.current) return;
        if (e instanceof ApiError && e.code === "billing_off") setData("off");
        else setFailed(true);
      });
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (data === "off") return <CurrentPlan />;
  // Apple does not allow prices, plans or a way to buy them in the phone app.
  const inApp = isApp();
  return (
    <PageShell variant="form">
      <PageTitle className="text-2xl font-semibold mb-4">{inApp && data ? "Orders this month" : <>Plan &amp; Billing</>}</PageTitle>
      {data ? (
        inApp ? (
          <OrdersThisMonth usage={{ ...data.usage, guide: null, percent: null }} />
        ) : (
          <PlanBilling data={data} reload={load} />
        )
      ) : failed ? (
        <SettingsLoadFailed what="your plan" onRetry={() => { setFailed(false); void load(); }} />
      ) : (
        <SettingsContentSkeleton cards={3} fieldsPerCard={2} />
      )}
    </PageShell>
  );
}
