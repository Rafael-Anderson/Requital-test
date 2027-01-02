"use client";

import { useState, type ReactNode } from "react";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { FormError } from "@/components/money/parts";

// A small form on top of a page: `save` answers the word for "done", or throws what is
// missing as a text. It closes only when the server has it.
export default function FormModal({ title, save, saveLabel, onClose, onDone, size = "md", children }: { title: string; save: () => Promise<string>; saveLabel: string; onClose: () => void; onDone: () => void; size?: "sm" | "md" | "lg"; children: ReactNode }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      onClose={onClose}
      size={size}
      title={title}
      trapFocus
      footer={(close) => (
        <>
          <Button type="button" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="money-form" variant="primary" loading={busy}>
            {saveLabel}
          </Button>
        </>
      )}
    >
      <form
        id="money-form"
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            toast(await save());
            onDone();
            onClose();
          } catch (x) {
            setError(x instanceof Error ? x.message : "That did not work. Try again.");
            setBusy(false);
          }
        }}
      >
        {children}
        <FormError>{error}</FormError>
      </form>
    </Modal>
  );
}

// What a form is still missing, said under it.
export function need(ok: unknown, text: string): asserts ok {
  if (!ok) throw new Error(text);
}
