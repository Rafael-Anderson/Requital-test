"use client";

import { useEffect, useState, type FormEvent } from "react";
import { onStepUpNeeded, PlatformApiError, platformStepUp } from "@/lib/platform-api";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";

interface Ask {
  method: "code" | "password";
  answer: (ok: boolean) => void;
}

// Asks for the two-factor code (or the password) when the server wants a
// dangerous action confirmed. Mounted once in the platform layout; lib/platform-api
// opens it and sends the action again after a right answer.
export default function ConfirmItsYou() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(
    () =>
      onStepUpNeeded(
        (method) =>
          new Promise<boolean>((answer) => {
            setValue("");
            setError(null);
            setAsk({ method, answer });
          }),
      ),
    [],
  );

  if (!ask) return null;
  const isCode = ask.method === "code";

  function close(ok: boolean) {
    ask!.answer(ok);
    setAsk(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await platformStepUp(isCode ? { code: value.trim() } : { password: value });
      close(true);
    } catch (err) {
      setError(
        err instanceof PlatformApiError && err.status !== 401 && err.status !== 404
          ? err.message
          : "Could not check that. Sign in again and retry.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Confirm it is you" size="sm" trapFocus onClose={() => close(false)}>
      {(requestClose) => (
        <form onSubmit={submit} className="space-y-4">
          <p className="text-sm text-text-muted">
            This action affects a shop or the whole platform.{" "}
            {isCode
              ? "Enter the code from your authenticator app, or a recovery code."
              : "Enter your password to go on."}
          </p>
          <Input
            label={isCode ? "Two-factor code" : "Password"}
            type={isCode ? "text" : "password"}
            autoComplete={isCode ? "one-time-code" : "current-password"}
            autoFocus
            required
            value={value}
            onChange={(e) => setValue(e.target.value)}
            error={error ?? undefined}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={requestClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={busy}>
              Confirm
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
