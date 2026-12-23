"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { getShop, updateShop } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import ActionBar from "@/components/phone/ActionBar";
import StaffPushCard from "@/components/StaffPushCard";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import PageShell from "@/components/ui/PageShell";
import { useToast } from "@/components/ui/Toast";
import SettingsContentSkeleton, { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";

type Emails = {
  notifyEmail: boolean;
  notifyAbandonedCart: boolean;
  abandonedCartWindowMinutes: number;
  notifyLowStockDigest: boolean;
  notifyDailySalesSummary: boolean;
  notifyWeeklyDigest: boolean;
};

// The shop's own emails, moved here from Business Information. Same PATCH /shop.
function ShopEmails() {
  const [form, setForm] = useState<Emails | null>(null);
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let live = true;
    getShop()
      .then((s) => {
        if (!live) return;
        setLoadError(false);
        setForm({
          notifyEmail: s.notifyEmail,
          notifyAbandonedCart: s.notifyAbandonedCart,
          abandonedCartWindowMinutes: s.abandonedCartWindowMinutes,
          notifyLowStockDigest: s.notifyLowStockDigest,
          notifyDailySalesSummary: s.notifyDailySalesSummary,
          notifyWeeklyDigest: s.notifyWeeklyDigest,
        });
      })
      .catch(() => live && setLoadError(true));
    return () => {
      live = false;
    };
  }, [reloadKey]);

  if (!form) {
    return loadError ? (
      <SettingsLoadFailed
        onRetry={() => {
          setLoadError(false);
          setReloadKey((k) => k + 1);
        }}
      />
    ) : (
      <SettingsContentSkeleton />
    );
  }
  const set = (change: Partial<Emails>) => setForm({ ...form, ...change });

  async function handleSave() {
    setSaving(true);
    try {
      await updateShop(form!);
      toast("Notifications saved");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save notifications", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Card>
        <h3 className="mb-1 text-[15px] font-bold text-text-primary dark:text-zinc-50">Emails to customers</h3>
        <p className="mb-3 text-xs text-text-faint">
          For WhatsApp messages, see{" "}
          <Link href="/integrations/messaging" className="text-accent-text dark:text-accent hover:underline">
            Integrations &gt; Messaging
          </Link>
          .
        </p>
        <div className="space-y-3">
          <Checkbox label="Order confirmation, delivery and pickup updates" checked={form.notifyEmail} onChange={(e) => set({ notifyEmail: e.target.checked })} />
          <div>
            <Checkbox label="Abandoned cart recovery emails" checked={form.notifyAbandonedCart} onChange={(e) => set({ notifyAbandonedCart: e.target.checked })} />
            {form.notifyAbandonedCart && (
              <div className="ms-6 mt-2 max-w-60">
                <Input
                  label="Wait before sending (minutes)"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  value={form.abandonedCartWindowMinutes}
                  onChange={(e) => set({ abandonedCartWindowMinutes: Number(e.target.value) })}
                />
              </div>
            )}
          </div>
        </div>
      </Card>

      <Card>
        <h3 className="mb-1 text-[15px] font-bold text-text-primary dark:text-zinc-50">Emails to you</h3>
        <p className="mb-3 text-xs text-text-faint">Sent to the shop&apos;s email address.</p>
        <div className="space-y-3">
          <Checkbox label="A daily low-stock summary" checked={form.notifyLowStockDigest} onChange={(e) => set({ notifyLowStockDigest: e.target.checked })} />
          <Checkbox label="A daily sales summary when the shop closes" checked={form.notifyDailySalesSummary} onChange={(e) => set({ notifyDailySalesSummary: e.target.checked })} />
          <Checkbox label="A weekly sales digest every Monday" checked={form.notifyWeeklyDigest} onChange={(e) => set({ notifyWeeklyDigest: e.target.checked })} />
        </div>
      </Card>

      <ActionBar>
        <Button variant="primary" onClick={handleSave} disabled={saving} loading={saving} className="w-fit">
          <Check className="size-4 inline -mt-0.5 me-1" />
          Save changes
        </Button>
      </ActionBar>
    </>
  );
}

export default function NotificationsPage() {
  const { user } = useAuth();
  return (
    <PageShell>
      <div className="space-y-4">
        <StaffPushCard />
        {user?.role === "admin" && <ShopEmails />}
      </div>
    </PageShell>
  );
}
