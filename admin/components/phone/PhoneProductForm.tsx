"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronLeft, CircleAlert } from "lucide-react";
import ActionBar from "@/components/phone/ActionBar";
import { PLAIN, SOFT, TITLE } from "@/components/phone/look";
import ProductFormStepBasics from "@/components/ProductFormStepBasics";
import ProductFormStepOrganization from "@/components/ProductFormStepOrganization";
import ProductFormStepPricing from "@/components/ProductFormStepPricing";
import Button from "@/components/ui/Button";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import PageShell from "@/components/ui/PageShell";
import Sheet from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";
import type { ProductFormState } from "@/lib/useProductForm";

type StepId = "photos" | "price" | "stock" | "organize" | "description" | "options" | "delivery" | "publish";

// What each step asks for, in the order a merchant thinks of it. The same fields as on a
// wider screen, a few at a time.
const STEPS: { id: StepId; label: string; about: string; fields: string[] }[] = [
  { id: "photos", label: "Photos and name", about: "What customers see first", fields: ["name", "image"] },
  { id: "price", label: "Price", about: "Price, tax and gift cards", fields: ["price", "giftCardDenominations"] },
  { id: "stock", label: "Stock", about: "Quantity, SKU and recipe", fields: ["sku", "recipe"] },
  { id: "organize", label: "Collections", about: "Collections, brand and tags", fields: ["collections"] },
  { id: "description", label: "Description", about: "Size, care, what is inside", fields: [] },
  { id: "options", label: "Options and details", about: "Variants, attributes and questions", fields: [] },
  { id: "delivery", label: "Delivery", about: "Delivery time, weight and size", fields: [] },
  { id: "publish", label: "Status and search", about: "Available or hidden, web address", fields: [] },
];

// The product form on a phone: short steps, one main button in reach of the thumb. Steps
// can be opened in any order, and a product can be saved as soon as nothing is missing.
export default function PhoneProductForm({ form, onSaved }: { form: ProductFormState; onSaved: () => void }) {
  const toast = useToast();
  const [at, setAt] = useState(0);
  const [picking, setPicking] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  // Each option of a product with variants has its own price.
  const steps = STEPS.filter((s) => s.id !== "price" || !form.product?.hasVariants);
  const index = Math.min(at, steps.length - 1);
  const step = steps[index];
  const last = index === steps.length - 1;
  // What saving would still ask for. "Create now" appears once that is nothing.
  const missing = Object.keys(form.validateAll());
  const needed = (s: (typeof STEPS)[number]) => s.fields.some((f) => missing.includes(f));
  const wrong = (s: (typeof STEPS)[number]) => s.fields.some((f) => form.fieldErrors[f]);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo({ top: 0 });
    top.current?.focus({ preventScroll: true });
  }, [index]);

  function next() {
    if (step.id === "photos" && !form.validateStep1()) return;
    setAt(index + 1);
  }

  async function save() {
    const { ok, fieldErrors } = await form.handleSubmit();
    if (ok) return onSaved();
    const names = Object.keys(fieldErrors);
    if (!names.length) return; // The save itself failed, and said so.
    const to = steps.findIndex((s) => s.fields.some((f) => names.includes(f)));
    if (to >= 0) setAt(to);
    toast("Fix the highlighted fields to continue", "error");
  }

  const saveButton = (
    <Button type="button" variant={form.isEdit || last ? "primary" : "secondary"} onClick={() => void save()} disabled={form.saving} loading={form.saving}>
      {form.isEdit ? "Save" : last ? "Create product" : "Create now"}
    </Button>
  );
  const nextButton = (
    <Button type="button" variant={form.isEdit ? "secondary" : "primary"} onClick={next}>
      Next
    </Button>
  );

  return (
    <PageShell>
      <div className="mx-auto max-w-2xl space-y-3.5">
        <div ref={top} tabIndex={-1} className="flex items-center gap-2 outline-none">
          {index > 0 && (
            <button type="button" onClick={() => setAt(index - 1)} aria-label="Previous step" className={`flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-[14px] border border-border bg-white active:bg-border-light dark:border-white/10 dark:bg-zinc-900 ${TITLE}`}>
              <ChevronLeft className="size-6 rtl:rotate-180" aria-hidden="true" />
            </button>
          )}
          <button type="button" onClick={() => setPicking(true)} aria-haspopup="dialog" className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 rounded-[14px] px-1 text-start active:bg-border-light dark:active:bg-white/10">
            <span className="min-w-0">
              <span className={`block text-sm ${SOFT}`}>
                Step {index + 1} of {steps.length}
              </span>
              <span className={`block truncate text-xl font-extrabold tracking-[-0.015em] ${TITLE}`}>{step.label}</span>
            </span>
            <ChevronDown className={`size-6 shrink-0 ${SOFT}`} aria-hidden="true" />
          </button>
        </div>
        <div className="flex gap-1" aria-hidden="true">
          {steps.map((s, i) => (
            <span key={s.id} className={`h-1 flex-1 rounded-full ${i <= index ? "bg-accent dark:bg-brand-mint" : "bg-border dark:bg-white/15"}`} />
          ))}
        </div>

        {form.error && <InlineErrorMessage>{form.error}</InlineErrorMessage>}

        {step.id === "photos" && (
          <>
            <ProductFormStepBasics form={form} only="photos" />
            <ProductFormStepBasics form={form} only="name" />
          </>
        )}
        {(step.id === "price" || step.id === "stock" || step.id === "delivery") && <ProductFormStepPricing form={form} only={step.id} />}
        {step.id === "stock" && form.product?.hasVariants && (
          <p className={`px-1 text-[15px] ${SOFT}`}>This product has variants. Each one has its own price and stock, under Options and details.</p>
        )}
        {step.id === "description" && <ProductFormStepBasics form={form} only="description" />}
        {(step.id === "organize" || step.id === "options" || step.id === "publish") && <ProductFormStepOrganization form={form} only={step.id} />}

        {last && form.isEdit && (
          <button type="button" onClick={() => void form.handleDuplicate()} disabled={form.duplicating} className={PLAIN}>
            {form.duplicating ? "Duplicating…" : "Duplicate this product"}
          </button>
        )}

        <ActionBar>
          {form.isEdit ? (
            <>
              {!last && nextButton}
              {saveButton}
            </>
          ) : (
            <>
              {!last && !missing.length && saveButton}
              {last ? saveButton : nextButton}
            </>
          )}
        </ActionBar>
      </div>

      {picking && (
        <Sheet title="Steps" onClose={() => setPicking(false)}>
          <ol className="pb-4">
            {steps.map((s, i) => (
              <li key={s.id}>
                <button
                  type="button"
                  aria-current={i === index ? "step" : undefined}
                  onClick={() => {
                    setPicking(false);
                    setAt(i);
                  }}
                  className={`flex min-h-[60px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-start transition-colors active:bg-border-light dark:active:bg-white/10 ${i === index ? "bg-accent-tint dark:bg-accent/20" : ""}`}
                >
                  <span className="min-w-0">
                    <span className={`block text-base font-semibold ${TITLE}`}>{s.label}</span>
                    <span className={`block text-sm ${SOFT}`}>{s.about}</span>
                  </span>
                  {wrong(s) ? (
                    <CircleAlert className="size-5 shrink-0 text-danger-text dark:text-red-300" aria-label="Needs fixing" />
                  ) : needed(s) ? (
                    <span className="shrink-0 rounded-full bg-warning-bg px-2.5 py-1 text-[13px] font-semibold text-warning-text dark:bg-amber-500/15 dark:text-amber-300">To fill in</span>
                  ) : (
                    i === index && <Check className="size-5 shrink-0 text-accent dark:text-brand-mint" aria-hidden="true" />
                  )}
                </button>
              </li>
            ))}
          </ol>
        </Sheet>
      )}
    </PageShell>
  );
}
