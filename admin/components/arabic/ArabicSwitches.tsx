"use client";

import { useState } from "react";
import { updateShop } from "@/lib/api";
import { confirmDialog } from "@/lib/dialogs";
import Card from "@/components/ui/Card";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Toggle from "@/components/ui/Toggle";
import { useToast } from "@/components/ui/Toast";

export interface ArabicSettings {
  arabicEnabled: boolean;
  arabicFirst: boolean;
  invoiceBilingual: boolean;
}

const TITLE = "text-[15px] font-bold text-text-primary dark:text-zinc-50";
const HINT = "mt-1 text-xs text-text-faint max-md:text-sm";

// Whether shoppers get Arabic, which language comes first, and the two-language invoice.
// Each switch saves at once.
export default function ArabicSwitches({
  value,
  approved,
  mayTurnOn,
  missing,
  onChange,
}: {
  value: ArabicSettings;
  // Null until the lists have loaded.
  approved: boolean | null;
  mayTurnOn: boolean | null;
  missing: number | null;
  onChange: (next: ArabicSettings) => void;
}) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function change(part: Partial<ArabicSettings>, done: string) {
    setBusy(true);
    try {
      await updateShop(part);
      onChange({ ...value, ...part });
      toast(done);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save", "error");
    } finally {
      setBusy(false);
    }
  }

  async function turnOn() {
    const parts = [
      approved === false && "Requital's own Arabic texts have not been checked by a native speaker yet.",
      !!missing && `${missing} of your texts have no Arabic and will show in English.`,
    ].filter(Boolean);
    if (
      parts.length > 0 &&
      !(await confirmDialog({ title: "Show your shop in Arabic?", message: parts.join(" "), confirmLabel: "Turn on Arabic" }))
    )
      return;
    await change({ arabicEnabled: true }, "Arabic is on. Shoppers see it within a minute.");
  }

  // A shop that already sells in Arabic is never locked: it can turn it off and see why.
  const locked = !value.arabicEnabled && mayTurnOn !== true;

  return (
    <Card>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className={TITLE}>Sell in English and Arabic</h3>
          <p className={HINT}>
            Shoppers get a language switch on every page, and a customer&apos;s emails follow the language they ordered in. Your English
            addresses stay the same. This admin stays in English.
          </p>
        </div>
        <Toggle
          label="Sell in English and Arabic"
          checked={value.arabicEnabled}
          disabled={busy || locked}
          describedBy={approved === false ? "arabic-approval" : undefined}
          onChange={(on) => void (on ? turnOn() : change({ arabicEnabled: false }, "Arabic is off. Your Arabic texts are kept."))}
        />
      </div>

      {approved === false && (
        <p id="arabic-approval" role="note" className="mt-4 rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
          {locked
            ? "You can't turn this on yet. Requital wrote the Arabic for buttons, checkout and emails, and a native speaker is still checking it. You can already write the Arabic for your own texts below: it is saved, and shoppers see it once Arabic is on."
            : "Not checked yet: the Arabic for buttons, checkout and emails was written by Requital and no native speaker has approved it."}
        </p>
      )}

      {value.arabicEnabled && (
        <div className="mt-5 grid gap-5 border-t border-border pt-5 md:grid-cols-2 dark:border-white/10">
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-text-secondary dark:text-zinc-400">First language</p>
            <SegmentedToggle
              value={value.arabicFirst ? "ar" : "en"}
              onChange={(v) => !busy && void change({ arabicFirst: v === "ar" }, v === "ar" ? "New visitors see Arabic first" : "New visitors see English first")}
              options={[
                { value: "en", label: "English" },
                { value: "ar", label: "Arabic" },
              ]}
            />
            <p className={HINT}>What a new visitor to your home page sees. After that we remember their choice.</p>
          </div>
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[13px] font-medium text-text-secondary dark:text-zinc-400">Invoices in both languages</p>
              <p className={HINT}>New invoices show English and Arabic together, with your TRN. Invoices already issued do not change.</p>
            </div>
            <Toggle
              label="Invoices in both languages"
              checked={value.invoiceBilingual}
              disabled={busy}
              onChange={(on) => void change({ invoiceBilingual: on }, on ? "New invoices are in English and Arabic" : "New invoices are in English")}
            />
          </div>
        </div>
      )}
    </Card>
  );
}
