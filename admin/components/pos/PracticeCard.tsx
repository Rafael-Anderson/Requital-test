"use client";

import { useEffect, useState } from "react";
import { GraduationCap } from "lucide-react";
import { clearPractice, PRACTICE_NAMES } from "@/components/pos/Practice";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { pos } from "@/lib/api";
import type { PracticeState } from "@/lib/pos-types";
import { goPractise } from "@/lib/practice";
import { forgetTill } from "@/lib/till";

/** Practice mode in the settings: open it, or clear it. */
export default function PracticeCard() {
  const [state, setState] = useState<PracticeState | null>(null);
  const toast = useToast();
  useEffect(() => {
    let live = true;
    pos.practice
      .state()
      .then((s) => live && setState(s))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  async function clear() {
    try {
      if (!(await clearPractice())) return;
      forgetTill("practice");
      setState((s) => s && { ...s, kind: null });
      toast("Practice mode is empty");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  }
  return (
    <Card>
      <h3 className="mb-2 text-[15px] font-bold text-text-primary dark:text-zinc-50">Practice mode</h3>
      <p className="text-sm text-text-muted">Staff learn on the real screens. Nothing in it touches your stock, orders, reports, customers, kitchen or cash. You can fill it with your own products, a sample restaurant or a sample counter.</p>
      {state?.kind && <p className="mt-2 text-sm font-medium text-text-primary dark:text-zinc-50">Now in it: {PRACTICE_NAMES[state.kind].toLowerCase()}.</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button onClick={() => goPractise(true)}>
          <GraduationCap className="-mt-0.5 me-1.5 inline size-4" aria-hidden="true" />
          {state?.kind ? "Open practice mode" : "Set up practice mode"}
        </Button>
        {state?.kind && state.mayManage && <Button onClick={() => void clear()}>Clear practice</Button>}
      </div>
    </Card>
  );
}
