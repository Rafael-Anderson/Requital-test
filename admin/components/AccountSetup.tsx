"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import AuthCard from "@/components/auth/AuthCard";
import Button from "@/components/ui/Button";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import { useUnsavedChangesGuard } from "@/lib/useUnsavedChangesGuard";
import { FIELD_STEP, STEP_LABELS, useAccountSetupForm } from "@/lib/useAccountSetupForm";
import AccountSetupStepPersonal from "@/components/AccountSetupStepPersonal";
import AccountSetupStepShop from "@/components/AccountSetupStepShop";

export default function AccountSetup() {
  const form = useAccountSetupForm();
  const [step, setStep] = useState(0);
  const last = step === STEP_LABELS.length - 1;

  // Nothing to warn about until something was typed.
  const suppressGuardRef = useRef(true);
  useUnsavedChangesGuard(suppressGuardRef);

  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  function registerFieldRef(field: string) {
    return (el: HTMLElement | null) => {
      fieldRefs.current[field] = el;
    };
  }

  // Opens the step of the first field that still needs something and puts the cursor there.
  function showFirst(errors: Record<string, string>) {
    const field = Object.keys(FIELD_STEP).find((f) => errors[f]);
    if (!field) return;
    setStep(FIELD_STEP[field]);
    setTimeout(() => fieldRefs.current[field]?.focus());
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!last) {
      const errors = form.validateStep(step);
      if (Object.keys(errors).length) showFirst(errors);
      else setStep(step + 1);
      return;
    }
    const { ok, errors } = await form.handleSubmit();
    if (!ok) return showFirst(errors);
    suppressGuardRef.current = true;
    form.router.push("/");
  }

  return (
    <AuthCard heading="Open your shop" subtitle="Two short steps. You can change the details later.">
      <form onSubmit={(e) => void submit(e)} onChange={() => (suppressGuardRef.current = false)} noValidate className="space-y-5">
        <div>
          <p className="text-sm font-semibold text-text-secondary dark:text-zinc-300">
            Step {step + 1} of {STEP_LABELS.length}: {STEP_LABELS[step]}
          </p>
          <div className="mt-2 flex gap-1" aria-hidden="true">
            {STEP_LABELS.map((label, i) => (
              <span key={label} className={`h-1 flex-1 rounded-full ${i <= step ? "bg-accent" : "bg-border dark:bg-white/15"}`} />
            ))}
          </div>
        </div>

        {form.submitError && <InlineErrorMessage>{form.submitError}</InlineErrorMessage>}

        {step === 0 && <AccountSetupStepPersonal form={form} registerFieldRef={registerFieldRef} />}
        {step === 1 && <AccountSetupStepShop form={form} registerFieldRef={registerFieldRef} />}

        <div className="flex gap-2.5 [&>button]:max-md:min-h-12">
          {step > 0 && (
            <Button type="button" variant="secondary" onClick={() => setStep(step - 1)}>
              Back
            </Button>
          )}
          <Button type="submit" variant="primary" className="flex-1" disabled={form.submitting} loading={form.submitting}>
            {last ? "Create my shop" : "Next"}
          </Button>
        </div>

        <p className="text-center text-sm text-text-muted dark:text-zinc-400">
          Already have a shop?{" "}
          <Link href="/login" className="underline decoration-transparent hover:decoration-current">
            Sign in
          </Link>
        </p>
      </form>
    </AuthCard>
  );
}
