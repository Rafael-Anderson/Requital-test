"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { getShop, updateShop } from "@/lib/api";
import ActionBar from "@/components/phone/ActionBar";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Checkbox from "@/components/ui/Checkbox";
import PageShell from "@/components/ui/PageShell";
import { useToast } from "@/components/ui/Toast";
import SettingsContentSkeleton, { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";

const HINT = "ms-6 mt-1.5 text-xs text-text-faint max-md:text-sm";

export default function GiftsPage() {
  const [form, setForm] = useState<{ giftOptionsEnabled: boolean; occasionRemindersEnabled: boolean } | null>(null);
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
        setForm({ giftOptionsEnabled: s.giftOptionsEnabled, occasionRemindersEnabled: s.occasionRemindersEnabled });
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

  async function handleSave() {
    setSaving(true);
    try {
      await updateShop(form!);
      toast("Gift settings saved");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save the gift settings", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <PageShell>
      <div className="space-y-4">
        <Card>
          <h3 className="mb-2 text-[15px] font-bold text-text-primary dark:text-zinc-50">At checkout</h3>
          <Checkbox
            label="Offer gift options"
            checked={form.giftOptionsEnabled}
            onChange={(e) => setForm({ ...form, giftOptionsEnabled: e.target.checked })}
          />
          <p className={HINT}>
            Shoppers can mark an order as a gift, hide the prices and hide who it is from. The packing slip and the
            rider follow what they chose. An order with hidden prices is paid online, never at the door. Customers with
            an account can also save the people they send gifts to.
          </p>
        </Card>
        <Card>
          <h3 className="mb-2 text-[15px] font-bold text-text-primary dark:text-zinc-50">Date reminders</h3>
          <Checkbox
            label="Email customers before a date they saved"
            checked={form.giftOptionsEnabled && form.occasionRemindersEnabled}
            disabled={!form.giftOptionsEnabled}
            onChange={(e) => setForm({ ...form, occasionRemindersEnabled: e.target.checked })}
          />
          <p className={HINT}>
            {form.giftOptionsEnabled
              ? "Only a customer who asked for it gets one email before that date, with a link to order again and a link to stop. The person receiving the gift is never contacted."
              : "Turn on gift options first. Dates are saved with the people customers send gifts to."}
          </p>
        </Card>
        <ActionBar>
          <Button variant="primary" onClick={handleSave} disabled={saving} loading={saving} className="w-fit">
            <Check className="size-4 inline -mt-0.5 me-1" />
            Save changes
          </Button>
        </ActionBar>
      </div>
    </PageShell>
  );
}
