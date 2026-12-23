"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import Sheet from "@/components/ui/Sheet";
import { MAIN, TITLE } from "@/components/rider/parts";

const OTHER = "Something else";

// One question, big rows, one button. Nothing is sent until the button.
export default function ReasonSheet({
  title,
  subtitle,
  reasons,
  action,
  busy,
  error,
  onClose,
  onPick,
}: {
  title: string;
  subtitle?: string;
  reasons: string[];
  action: string;
  busy: boolean;
  error?: string | null;
  onClose: () => void;
  onPick: (reason: string) => void;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [text, setText] = useState("");
  const reason = chosen === OTHER ? text.trim() : chosen;
  return (
    <Sheet
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      footer={
        <>
          {error && (
            <p role="alert" className="mb-3 text-center text-[15px] font-semibold text-danger-text dark:text-red-300">
              {error}
            </p>
          )}
          <button type="button" className={MAIN} disabled={busy || !reason || reason.length < 3} onClick={() => onPick(reason!)}>
            {action}
          </button>
        </>
      }
    >
      <div role="radiogroup" aria-label={title} className="space-y-2.5">
        {[...reasons, OTHER].map((r) => {
          const on = chosen === r;
          return (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setChosen(r)}
              className={`flex min-h-[58px] w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border px-4 text-start text-base font-semibold ${TITLE} ${
                on ? "border-accent bg-accent-tint/60 ring-1 ring-accent dark:border-brand-mint dark:bg-accent/15 dark:ring-brand-mint" : "border-border dark:border-white/10"
              }`}
            >
              {r}
              {on && <Check className="size-5 text-accent dark:text-brand-mint" aria-hidden="true" />}
            </button>
          );
        })}
        {chosen === OTHER && (
          <input
            autoFocus
            aria-label="What happened"
            placeholder="What happened?"
            maxLength={200}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className={`h-14 w-full rounded-2xl border border-border bg-white px-4 text-base dark:border-white/15 dark:bg-zinc-800 ${TITLE}`}
          />
        )}
      </div>
    </Sheet>
  );
}
