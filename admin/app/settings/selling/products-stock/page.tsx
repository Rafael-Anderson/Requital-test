"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { getShop, updateShop } from "@/lib/api";
import ActionBar from "@/components/phone/ActionBar";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Checkbox from "@/components/ui/Checkbox";
import PageShell from "@/components/ui/PageShell";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import { useToast } from "@/components/ui/Toast";
import SettingsContentSkeleton, { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";

// Moved here from Business Information. Same two fields through the same PATCH /shop.
export default function ProductsStockPage() {
  const [form, setForm] = useState<{ autoDeductIngredientStock: boolean; productEditorMode: "simple" | "advanced" } | null>(null);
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
        setForm({ autoDeductIngredientStock: s.autoDeductIngredientStock, productEditorMode: s.productEditorMode });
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
      toast("Products and stock saved");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save products and stock", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <PageShell>
      <div className="space-y-4">
        <Card>
          <h3 className="mb-2 text-[15px] font-bold text-text-primary dark:text-zinc-50">Inventory</h3>
          <Checkbox
            label="Auto-deduct recipe ingredient stock on order completion"
            checked={form.autoDeductIngredientStock}
            onChange={(e) => setForm({ ...form, autoDeductIngredientStock: e.target.checked })}
          />
          <p className="ms-6 mt-1.5 text-xs text-text-faint">
            On by default. Applies to recipe ingredients only. When a product has a recipe linked (Inventory &gt;
            Products), completing an order automatically deducts the linked ingredients&apos; stock at the fulfilling
            branch. Turn this off to keep recipe data for costing purposes only, without the system touching
            ingredient counts. Products without a recipe always deduct their own stock, whatever this is set to.
          </p>
        </Card>

        <Card>
          <h3 className="mb-2 text-[15px] font-bold text-text-primary dark:text-zinc-50">Product Editor</h3>
          <p className="mb-3 text-xs text-text-faint">
            Simple starts with a focused form. Variants and extras are off by default but available on any product.
            Advanced shows everything expanded from the start.
          </p>
          <SegmentedToggle
            value={form.productEditorMode}
            onChange={(productEditorMode) => setForm({ ...form, productEditorMode })}
            options={[
              { value: "simple", label: "Simple" },
              { value: "advanced", label: "Advanced" },
            ]}
          />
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
