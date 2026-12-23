"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { getOutlet, updateOutlet } from "@/lib/api";
import type { Outlet } from "@/lib/types";
import Skeleton from "@/components/ui/Skeleton";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import { useToast } from "@/components/ui/Toast";
import OutletEditSidebar, { OUTLET_TABS, type OutletEditTab } from "@/components/OutletEditSidebar";
import MenuCard from "@/components/phone/MenuCard";
import { CARD, TITLE } from "@/components/phone/look";
import Toggle from "@/components/ui/Toggle";
import { usePhoneBack } from "@/lib/phone-chrome";
import { usePhone } from "@/lib/usePhone";
import OutletBasicInfoTab from "@/components/OutletBasicInfoTab";
import OutletAddressTab from "@/components/OutletAddressTab";
import OutletDeliveryTab from "@/components/OutletDeliveryTab";
import OutletPickupTab from "@/components/OutletPickupTab";
import OutletQrTab from "@/components/OutletQrTab";
import PageShell from "@/components/ui/PageShell";
import SettingsContentSkeleton, { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";
import PageTitle from "@/components/ui/PageTitle";

// A phone shows the outlet's parts as a list and each one as its own page (?tab=), so the
// back arrow works; a desktop keeps them side by side.
export default function EditOutletPage() {
  return (
    <Suspense>
      <EditOutlet />
    </Suspense>
  );
}

function EditOutlet() {
  const params = useParams<{ outletId: string }>();
  const outletId = Number(params.outletId);

  const [outlet, setOutlet] = useState<Outlet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useSearchParams().get("tab");
  const opened = OUTLET_TABS.find((t) => t.id === asked) ?? null;
  const [picked, setActiveTab] = useState<OutletEditTab>("basic");
  const phone = usePhone();
  const activeTab = phone && opened ? opened.id : picked;
  const base = `/settings/outlets/${params.outletId}/edit`;
  usePhoneBack(phone ? (opened ? base : "/settings/outlets") : null);
  const toast = useToast();

  const refresh = useCallback(async () => {
    try {
      setOutlet(await getOutlet(outletId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load outlet");
    }
  }, [outletId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function handleToggleActive() {
    if (!outlet) return;
    const nextActive = !outlet.active;
    setOutlet({ ...outlet, active: nextActive });
    try {
      await updateOutlet(outlet.id, { active: nextActive });
      toast(nextActive ? "Outlet activated" : "Outlet deactivated");
    } catch (err) {
      setOutlet(outlet); // revert on failure
      toast(err instanceof Error ? err.message : "Failed to update outlet status", "error");
    }
  }

  return (
    <PageShell>
      {error && <InlineErrorMessage className="mb-4">{error}</InlineErrorMessage>}

      {!outlet && !error ? (
        <div className="space-y-4">
          <Skeleton className="h-8 w-64" />
          <SettingsContentSkeleton cards={2} />
        </div>
      ) : !outlet ? (
        <SettingsLoadFailed what="the outlet" onRetry={refresh} />
      ) : (
        <>
          <PageTitle className="text-2xl font-semibold mb-6" phone={opened?.label ?? outlet.name} subtitle={opened ? outlet.name : undefined}>
            Edit &quot;{outlet.name}&quot;
          </PageTitle>
          {phone && !opened ? (
            <div className="space-y-3.5">
              <div className={`${CARD} flex min-h-14 items-center justify-between gap-3 px-4 py-2`}>
                <span className={`text-base font-bold ${TITLE}`}>Outlet is {outlet.active ? "active" : "inactive"}</span>
                <Toggle checked={outlet.active} onChange={handleToggleActive} label="Outlet active" />
              </div>
              <MenuCard label="Outlet settings" rows={OUTLET_TABS.map((t) => ({ href: `${base}?tab=${t.id}`, label: t.label, description: t.sublabel, icon: t.icon }))} />
            </div>
          ) : (
            <div className="flex gap-8">
              <OutletEditSidebar active={activeTab} onSelect={setActiveTab} outletActive={outlet.active} onToggleActive={handleToggleActive} />
              <div className="min-w-0 flex-1">
                {activeTab === "basic" && <OutletBasicInfoTab outlet={outlet} onSaved={refresh} />}
                {activeTab === "address" && <OutletAddressTab outlet={outlet} onSaved={refresh} />}
                {activeTab === "delivery" && <OutletDeliveryTab outlet={outlet} onSaved={refresh} />}
                {activeTab === "pickup" && <OutletPickupTab outlet={outlet} onSaved={refresh} />}
                {activeTab === "qr" && <OutletQrTab outlet={outlet} />}
              </div>
            </div>
          )}
        </>
      )}
    </PageShell>
  );
}
