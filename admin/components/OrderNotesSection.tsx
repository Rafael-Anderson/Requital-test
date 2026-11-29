"use client";

import { useId, useState } from "react";
import { addOrderNote } from "@/lib/api";
import type { OrderNote } from "@/lib/types";
import Button from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";

// Staff-only note thread — reused by both order-viewing surfaces
// (OrderDetailModal and the standalone /orders/[id] page) so the two never
// drift into separate implementations of the same feature.
export default function OrderNotesSection({
  orderId,
  notes,
  onAdded,
}: {
  orderId: number;
  notes: OrderNote[];
  onAdded: () => void;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const inputId = useId();

  async function handleAdd() {
    if (!draft.trim()) return;
    setSaving(true);
    try {
      await addOrderNote(orderId, draft.trim());
      setDraft("");
      onAdded();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to add note", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="border border-border rounded-lg p-4 dark:border-white/10">
      <h3 className="font-medium mb-3">Staff notes</h3>

      <label htmlFor={inputId} className="mb-1.5 block text-[13px] font-medium text-text-secondary dark:text-zinc-400">
        Note
      </label>
      {/* The row holds only the box and the button: the button stretches to the box's
          height (also when it is resized) and never reaches up to the label. */}
      <div className="flex items-stretch gap-2" data-testid="order-note-row">
        <textarea
          id={inputId}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Leave a note for other staff…"
          rows={2}
          className="min-w-0 flex-1 rounded-[10px] border border-border bg-surface px-3 py-2 text-sm outline-none transition-shadow placeholder:text-text-faint focus:border-accent focus:ring-[3px] focus:ring-accent/20 resize-y dark:border-white/15 dark:bg-zinc-900"
        />
        <Button variant="secondary" size="sm" className="shrink-0" onClick={handleAdd} disabled={saving || !draft.trim()}>
          Add
        </Button>
      </div>

      {notes.length > 0 && (
        <div className="mt-3 space-y-3">
          {notes.map((n) => (
            <div key={n.id} className="text-sm border-t border-gray-200 pt-2 dark:border-white/10 first:border-t-0 first:pt-0">
              <p className="whitespace-pre-wrap">{n.note}</p>
              <p className="text-xs text-text-faint mt-1">
                {n.author.name} · {new Date(n.createdAt).toLocaleString()}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
