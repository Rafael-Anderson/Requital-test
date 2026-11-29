"use client";

// In-app replacements for window.confirm / window.prompt (never use the native
// ones: tools/check-native-dialogs.js fails the build on them). Each call mounts
// one dialog built on the shared Modal (focus trap, Escape closes, portal to
// <body>, logical properties so RTL works) into its own root and resolves when
// it closes, so a call site keeps its old shape:
//
//   if (!(await confirmDialog({ message: "Delete this?", destructive: true }))) return;
//
// Imperative on purpose: several callers are plain helpers (lib/impersonation.ts)
// or event handlers outside any provider, and tests render components alone.
import { useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import Modal from "@/components/ui/Modal";
import Button from "@/components/ui/Button";

export interface ConfirmOptions {
  // The question, kept word for word from the old window.confirm text.
  message: string;
  title?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  // Deletes, cancels, resets: the confirm button is red.
  destructive?: boolean;
}

export interface PromptOptions {
  message: string;
  title?: string;
  defaultValue?: string;
  confirmLabel?: string;
  placeholder?: string;
}

function mount<T>(render: (done: (value: T) => void) => React.ReactNode): Promise<T> {
  return new Promise<T>((resolve) => {
    const host = document.createElement("div");
    host.setAttribute("data-dialog-host", "");
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    let settled = false;
    const done = (value: T) => {
      if (settled) return;
      settled = true;
      resolve(value);
      // Unmount after the current event finishes so React is not unmounting
      // the tree that is still handling the click.
      setTimeout(() => {
        root.unmount();
        host.remove();
      }, 0);
    };
    root.render(render(done));
  });
}

function ConfirmBox({ options, done }: { options: ConfirmOptions; done: (ok: boolean) => void }) {
  return (
    <Modal
      onClose={() => done(false)}
      size="sm"
      trapFocus
      title={options.title ?? "Please confirm"}
      footer={(close) => (
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={close}>
            {options.cancelLabel ?? "Cancel"}
          </Button>
          <Button
            variant={options.destructive ? "danger" : "primary"}
            data-testid="confirm-dialog-confirm"
            onClick={() => done(true)}
          >
            {options.confirmLabel ?? "OK"}
          </Button>
        </div>
      )}
    >
      <p className="text-sm text-text-secondary dark:text-zinc-300 whitespace-pre-line">{options.message}</p>
    </Modal>
  );
}

function PromptBox({ options, done }: { options: PromptOptions; done: (v: string | null) => void }) {
  const [value, setValue] = useState(options.defaultValue ?? "");
  return (
    <Modal
      onClose={() => done(null)}
      size="sm"
      trapFocus
      title={options.title ?? options.message}
      footer={(close) => (
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="prompt-dialog-form" data-testid="prompt-dialog-submit">
            {options.confirmLabel ?? "OK"}
          </Button>
        </div>
      )}
    >
      <form
        id="prompt-dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          done(value);
        }}
      >
        <label className="block text-sm text-text-secondary dark:text-zinc-300">
          {options.title ? options.message : <span className="sr-only">{options.message}</span>}
          <input
            type="text"
            value={value}
            placeholder={options.placeholder}
            onChange={(e) => setValue(e.target.value)}
            className="mt-1 h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-text-primary dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-100"
          />
        </label>
      </form>
    </Modal>
  );
}

// Resolves true only when the confirm button is pressed; Cancel, X and Escape give false.
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  if (typeof document === "undefined") return Promise.resolve(false);
  return mount<boolean>((done) => <ConfirmBox options={options} done={done} />);
}

// Resolves the typed text, or null when dismissed (same contract as window.prompt).
export function promptDialog(options: PromptOptions): Promise<string | null> {
  if (typeof document === "undefined") return Promise.resolve(null);
  return mount<string | null>((done) => <PromptBox options={options} done={done} />);
}
