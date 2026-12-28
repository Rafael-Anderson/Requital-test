"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { ApiError, pos } from "@/lib/api";
import type { PosSettings } from "@/lib/pos-types";
import ActionBar from "@/components/phone/ActionBar";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import PageShell from "@/components/ui/PageShell";
import Textarea from "@/components/ui/Textarea";
import { useToast } from "@/components/ui/Toast";
import TillsCard from "@/components/pos/TillsCard";
import SettingsContentSkeleton, { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";

const HEAD = "mb-2 text-[15px] font-bold text-text-primary dark:text-zinc-50";
const HINT = "mt-1.5 text-xs text-text-faint max-md:text-sm";

export default function PointOfSalePage() {
  const [form, setForm] = useState<(Omit<PosSettings, "cashierMaxDiscountPercent"> & { percent: string }) | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<"off" | "failed" | null>(null);
  const [turn, setTurn] = useState(0);
  const toast = useToast();

  useEffect(() => {
    let live = true;
    pos
      .settings()
      .then(({ cashierMaxDiscountPercent, ...s }) => {
        if (!live) return;
        setProblem(null);
        setForm({ ...s, percent: String(cashierMaxDiscountPercent) });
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

  const percent = Number(form.percent);
  const wrong = form.percent.trim() === "" || !Number.isFinite(percent) || percent < 0 || percent > 100;

  async function save() {
    setSaving(true);
    try {
      await pos.saveSettings({ cashierMaxDiscountPercent: percent, cashierCustomItems: form!.cashierCustomItems, cashierRefunds: form!.cashierRefunds, receiptFooter: form!.receiptFooter ?? "" });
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
        <TillsCard />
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
        <Card>
          <h3 className={HEAD}>Receipt</h3>
          <Textarea label="Text at the bottom" rows={3} maxLength={255} value={form.receiptFooter ?? ""} onChange={(e) => setForm({ ...form, receiptFooter: e.target.value })} placeholder="For example: thank you, and how to return something" />
          <p className={HINT}>Printed on 80 mm paper by the browser. Your shop name, branch, phone and TRN come from your settings.</p>
        </Card>
        <ActionBar>
          <Button variant="primary" onClick={() => void save()} disabled={saving || wrong} loading={saving} className="w-fit">
            <Check className="-mt-0.5 me-1 inline size-4" />
            Save changes
          </Button>
        </ActionBar>
      </div>
    </PageShell>
  );
}
