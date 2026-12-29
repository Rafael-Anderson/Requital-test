"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { ApiError, pos } from "@/lib/api";
import { roundingCoins } from "@/lib/cash-count";
import { formatAmount } from "@/lib/money";
import type { PosSettings } from "@/lib/pos-types";
import { useShopCurrency } from "@/lib/useShopCurrency";
import ActionBar from "@/components/phone/ActionBar";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import PageShell from "@/components/ui/PageShell";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Textarea from "@/components/ui/Textarea";
import { useToast } from "@/components/ui/Toast";
import GuestsCard from "@/components/pos/GuestsCard";
import PracticeCard from "@/components/pos/PracticeCard";
import QuestionsCard from "@/components/pos/QuestionsCard";
import PriceListsCard from "@/components/pos/PriceListsCard";
import StationsCard from "@/components/pos/StationsCard";
import TillsCard from "@/components/pos/TillsCard";
import SettingsContentSkeleton, { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";

const HEAD = "mb-2 text-[15px] font-bold text-text-primary dark:text-zinc-50";
const HINT = "mt-1.5 text-xs text-text-faint max-md:text-sm";

export default function PointOfSalePage() {
  const [form, setForm] = useState<(Omit<PosSettings, "cashierMaxDiscountPercent" | "serviceChargePercent" | "kitchenLateMinutes"> & { percent: string; service: string; late: string }) | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<"off" | "failed" | null>(null);
  const [turn, setTurn] = useState(0);
  const [screens, setScreens] = useState(0);
  const toast = useToast();
  const currency = useShopCurrency();
  const coins = currency ? roundingCoins(currency) : [];

  useEffect(() => {
    let live = true;
    pos
      .settings()
      .then(({ cashierMaxDiscountPercent, serviceChargePercent, kitchenLateMinutes, ...s }) => {
        if (!live) return;
        setProblem(null);
        setForm({ ...s, percent: String(cashierMaxDiscountPercent), service: String(serviceChargePercent), late: String(kitchenLateMinutes) });
      })
      .catch((err) => live && setProblem(err instanceof ApiError && err.status === 404 ? "off" : "failed"));
    return () => {
      live = false;
    };
  }, [turn]);

  if (problem === "off")
    return (
      <PageShell>
        <Card>
          <h3 className={HEAD}>Point of sale is not on for this shop</h3>
          <p className="text-sm text-text-muted">Ask Requital to switch it on for you.</p>
        </Card>
      </PageShell>
    );
  if (!form) return problem ? <SettingsLoadFailed onRetry={() => { setProblem(null); setTurn((t) => t + 1); }} /> : <SettingsContentSkeleton />;

  const bad = (text: string, most: number) => text.trim() === "" || !(Number(text) >= 0 && Number(text) <= most);
  const wrong = bad(form.percent, 100);
  const wrongService = bad(form.service, 50);
  const wrongLate = !(Number.isInteger(Number(form.late)) && Number(form.late) >= 1 && Number(form.late) <= 240);

  async function save() {
    setSaving(true);
    try {
      await pos.saveSettings({ mode: form!.mode, serviceChargePercent: Number(form!.service), waiterPayments: form!.waiterPayments, kitchenOrders: form!.kitchenOrders, kitchenLateMinutes: Number(form!.late), guestOrders: form!.guestOrders, kioskOn: form!.kioskOn, bookingOn: form!.bookingOn, bookingAuto: form!.bookingAuto, bookingMinutes: form!.bookingMinutes, bookingMaxGuests: form!.bookingMaxGuests, bookingDays: form!.bookingDays, bookingNoticeMinutes: form!.bookingNoticeMinutes, cashRounding: form!.cashRounding, cashierMaxDiscountPercent: Number(form!.percent), cashierCustomItems: form!.cashierCustomItems, cashierRefunds: form!.cashierRefunds, receiptFooter: form!.receiptFooter ?? "" });
      toast("Point of sale settings saved");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save the settings", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <PageShell>
      <div className="space-y-4">
        <Card>
          <h3 className={HEAD}>The till</h3>
          <p className="text-sm text-text-muted">It uses your products, prices, tax, discounts and stock. A sale is a normal order with the tag Till.</p>
          <Link href="/pos" className="mt-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent-text hover:underline max-md:text-base dark:text-accent">
            Open the till
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </Card>
        <PracticeCard />
        <Card>
          <h3 className={HEAD}>Guides for your staff</h3>
          <p className="text-sm text-text-muted">One page each for the owner, the cashier, the waiter and the kitchen. Print them and hang them up.</p>
          <Link href="/pos/guide" className="mt-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent-text hover:underline max-md:text-base dark:text-accent">
            Open the guides
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </Card>
        <Card>
          <h3 className={HEAD}>How you sell</h3>
          <SegmentedToggle value={form.mode} onChange={(mode) => setForm({ ...form, mode })} options={[{ value: "counter", label: "At a counter" }, { value: "restaurant", label: "At tables" }]} />
          <p className={HINT}>{form.mode === "counter" ? "For a flower or gift shop: products, bill, payment." : "For a restaurant or cafe: the till opens on your tables. Selling without a table still works."}</p>
          {form.mode === "restaurant" && (
            <div className="mt-4 space-y-4">
              <Link href="/pos/floor" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent-text hover:underline max-md:text-base dark:text-accent">
                Draw your tables
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <div className="max-w-xs">
                <Input label="Service charge, in percent" inputMode="decimal" value={form.service} onChange={(e) => setForm({ ...form, service: e.target.value })} error={wrongService ? "Enter a number from 0 to 50" : undefined} />
                <p className={HINT}>0 means none. Only for bills at a table, after the discount, with your normal tax. Ask your accountant whether you may charge it and how to show it.</p>
              </div>
              <Checkbox label="Waiters may take payments" checked={form.waiterPayments} onChange={(e) => setForm({ ...form, waiterPayments: e.target.checked })} />
              <p className={HINT}>Add waiters under Settings, Team. A waiter sees the tables and nothing else.</p>
            </div>
          )}
        </Card>
        <TillsCard />
        <StationsCard onCount={setScreens} />
        {screens > 0 && (
          <Card>
            <h3 className={HEAD}>What the kitchen screens show</h3>
            <div className="space-y-4">
              <fieldset>
                <legend className="mb-2 text-sm font-medium">Orders that do not come from the till</legend>
                <SegmentedToggle value={form.kitchenOrders} onChange={(kitchenOrders) => setForm({ ...form, kitchenOrders })} options={[{ value: "none", label: "None" }, { value: "apps", label: "Delivery apps" }, { value: "all", label: "All" }]} />
                <p className={HINT}>{form.kitchenOrders === "none" ? "Only what is sent from the till." : `${form.kitchenOrders === "apps" ? "Deliveroo, Talabat, noon and Udora orders" : "Your website, custom orders and delivery apps"}, once they are accepted and due today. Marking them ready here does not change them in Orders or in the app.`}</p>
              </fieldset>
              <div className="max-w-xs">
                <Input label="Late after, in minutes" inputMode="numeric" value={form.late} onChange={(e) => setForm({ ...form, late: e.target.value })} error={wrongLate ? "Enter a whole number from 1 to 240" : undefined} />
                <p className={HINT}>The ticket turns amber then, and red after twice as long.</p>
              </div>
            </div>
          </Card>
        )}
        <QuestionsCard />
        <PriceListsCard />
        <GuestsCard restaurant={form.mode === "restaurant"} form={form} onChange={(next) => setForm({ ...form, ...next })} />
        <Card>
          <h3 className={HEAD}>What a cashier may do without a manager</h3>
          <div className="space-y-4">
            <div className="max-w-xs">
              <Input label="Biggest discount, in percent" inputMode="decimal" value={form.percent} onChange={(e) => setForm({ ...form, percent: e.target.value })} error={wrong ? "Enter a number from 0 to 100" : undefined} />
              <p className={HINT}>0 means none. Discount codes always work.</p>
            </div>
            <Checkbox label="Add an item that is not in the products, with their own price" checked={form.cashierCustomItems} onChange={(e) => setForm({ ...form, cashierCustomItems: e.target.checked })} />
            <Checkbox label="Give money back for a finished sale" checked={form.cashierRefunds} onChange={(e) => setForm({ ...form, cashierRefunds: e.target.checked })} />
          </div>
          <p className={HINT}>Managers, branch managers and order managers may do all of this. Everything is in the activity log.</p>
        </Card>
        {coins.length > 0 && (
          <Card>
            <h3 className={HEAD}>Rounding cash</h3>
            <SegmentedToggle
              value={String(form.cashRounding ?? "off")}
              onChange={(v) => setForm({ ...form, cashRounding: v === "off" ? null : Number(v) })}
              options={[{ value: "off", label: "Off" }, ...coins.map((c) => ({ value: String(c), label: formatAmount(c, currency!) }))]}
            />
            <p className={HINT}>
              {form.cashRounding
                ? `Cash goes to the nearest ${formatAmount(form.cashRounding, currency!)}. The bill, its tax and card payments stay as they are. The difference is on the receipt and in the closing report. Ask your accountant how to book it.`
                : "Choose the smallest coin you use. Then a bill of 4.95 is paid with 5.00 in cash. Cards always pay the exact amount."}
            </p>
          </Card>
        )}
        <Card>
          <h3 className={HEAD}>Receipt</h3>
          <Textarea label="Text at the bottom" rows={3} maxLength={255} value={form.receiptFooter ?? ""} onChange={(e) => setForm({ ...form, receiptFooter: e.target.value })} placeholder="For example: thank you, and how to return something" />
          <p className={HINT}>Printed on 80 mm paper by the browser. Your shop name, branch, phone and TRN come from your settings.</p>
        </Card>
        <ActionBar>
          <Button variant="primary" onClick={() => void save()} disabled={saving || wrong || wrongService || (screens > 0 && wrongLate)} loading={saving} className="w-fit">
            <Check className="-mt-0.5 me-1 inline size-4" />
            Save changes
          </Button>
        </ActionBar>
      </div>
    </PageShell>
  );
}
