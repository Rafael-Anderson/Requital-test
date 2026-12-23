"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, KeyRound, Lock, X } from "lucide-react";
import Modal from "@/components/ui/Modal";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import { useToast } from "@/components/ui/Toast";
import {
  PlatformApiError,
  clearPlatformKey,
  listPlatformKeys,
  setPlatformKey,
  testPlatformKey,
  type PlatformKeyStatus,
  type PlatformKeyTestResult,
  type PlatformKeys,
} from "@/lib/platform-api";

// Platform admin > Settings > Environment variables. Values go in through a
// write-only field and never come back: the API returns status only. Saving or
// clearing needs a fresh two-factor code (step-up), checked by the server.

export function sourceLabel(k: Pick<PlatformKeyStatus, "source" | "editable">): string {
  switch (k.source) {
    case "platform":
      return "Configured via Platform settings";
    case "env":
      return "Configured via server .env";
    case "frontend":
      return "Set in the frontend build";
    default:
      return "Not configured";
  }
}

function changedLine(k: PlatformKeyStatus): string | null {
  if (!k.updatedAt) return null;
  const when = new Date(k.updatedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return `Last changed ${when}${k.updatedBy ? ` by ${k.updatedBy}` : ""}`;
}

function errorText(err: unknown, fallback: string) {
  return err instanceof Error && err.message ? err.message : fallback;
}

type Editing = { key: PlatformKeyStatus; mode: "replace" | "clear" } | null;

export default function PlatformKeysCard() {
  const toast = useToast();
  const [data, setData] = useState<PlatformKeys | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const [tests, setTests] = useState<Record<string, PlatformKeyTestResult | "running">>({});

  const refresh = useCallback(() => {
    setFailed(false);
    return listPlatformKeys()
      .then(setData)
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    let live = true;
    listPlatformKeys()
      .then((d) => live && setData(d))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const runTest = (name: string) => {
    setTests((t) => ({ ...t, [name]: "running" }));
    testPlatformKey(name)
      .then((r) => setTests((t) => ({ ...t, [name]: r })))
      .catch((e) =>
        setTests((t) => ({ ...t, [name]: { ok: false, reason: "error", message: errorText(e, "Test failed.") } })),
      );
  };

  if (failed && !data) return <LoadFailed what="platform keys" onRetry={() => void refresh()} />;
  if (!data) return <div className="text-sm text-slate-400">Loading...</div>;

  const groups = new Map<string, PlatformKeyStatus[]>();
  for (const k of data.keys) groups.set(k.group, [...(groups.get(k.group) ?? []), k]);

  return (
    <>
      {!data.merchantWhatsAppAlertsConfigured && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden />
          <div className="max-md:min-w-0 max-md:[overflow-wrap:anywhere]">
            <div className="font-semibold">Merchant WhatsApp alerts are off; alerts go by email.</div>
            <div className="text-amber-100/80">
              Set PLATFORM_WHATSAPP_PHONE_NUMBER_ID and PLATFORM_WHATSAPP_ACCESS_TOKEN below to send them by WhatsApp.
            </div>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-slate-800 bg-platform-surface p-6">
        <h2 className="mb-1 text-sm font-bold uppercase tracking-wide text-slate-400">Environment variables</h2>
        <p className="mb-4 text-xs text-slate-400">
          A value saved here wins over the server .env value. Values are write-only: they are never shown again.
          Saving or clearing needs a two-factor code.
        </p>
        <div className="space-y-6">
          {[...groups.entries()].map(([group, keys]) => (
            <section key={group} aria-label={group}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{group}</h3>
              <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800">
                {keys.map((k) => {
                  const result = tests[k.name];
                  return (
                    <li key={k.name} className="flex flex-col gap-2 p-3 md:flex-row md:items-start md:justify-between">
                      <div className="min-w-0">
                        <div className="break-all font-mono text-sm text-slate-200">{k.name}</div>
                        <div className="text-xs max-md:text-sm text-slate-400">{k.description}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                          <span
                            className={
                              k.source === "none"
                                ? "flex items-center gap-1 text-red-300"
                                : "flex items-center gap-1 text-emerald-300"
                            }
                          >
                            {k.source === "none" ? <X className="size-3.5" aria-hidden /> : <Check className="size-3.5" aria-hidden />}
                            {sourceLabel(k)}
                          </span>
                          {changedLine(k) && <span className="text-slate-400">{changedLine(k)}</span>}
                        </div>
                        {result && result !== "running" && (
                          <div
                            role="status"
                            className={`mt-1 text-xs ${result.ok ? "text-emerald-300" : "text-red-300"}`}
                          >
                            {result.message}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-2">
                        {!k.editable ? (
                          <span className="flex items-center gap-1 text-xs text-slate-400">
                            <Lock className="size-3.5" aria-hidden /> Server only
                          </span>
                        ) : (
                          <>
                            {k.test && (
                              <button
                                type="button"
                                onClick={() => runTest(k.name)}
                                disabled={result === "running"}
                                className="rounded-md border border-slate-700 px-2 py-1 text-xs font-semibold text-slate-100 hover:bg-slate-800 disabled:opacity-40"
                              >
                                {result === "running" ? "Testing..." : "Test connection"}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setEditing({ key: k, mode: "replace" })}
                              className="flex items-center gap-1 rounded-md border border-slate-700 px-2 py-1 text-xs font-semibold text-slate-100 hover:bg-slate-800"
                            >
                              <KeyRound className="size-3.5" aria-hidden /> Replace
                            </button>
                            {k.source === "platform" && (
                              <button
                                type="button"
                                onClick={() => setEditing({ key: k, mode: "clear" })}
                                className="rounded-md border border-red-500/40 px-2 py-1 text-xs font-semibold text-red-200 hover:bg-red-500/10"
                              >
                                Clear platform value
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </div>

      {editing && (
        <KeyDialog
          editing={editing}
          onClose={() => setEditing(null)}
          onDone={(msg) => {
            setEditing(null);
            toast(msg, "success");
            void refresh();
          }}
        />
      )}
    </>
  );
}

// Phone notifications need a key only we know; nobody hands one out. Made in
// this browser, so it exists nowhere until it is saved.
async function newPushKey(): Promise<string> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return (await crypto.subtle.exportKey("jwk", pair.privateKey)).d!;
}

function KeyDialog({
  editing,
  onClose,
  onDone,
}: {
  editing: NonNullable<Editing>;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { key, mode } = editing;
  const [value, setValue] = useState("");
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const formId = `platform-key-${mode}`;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (mode === "replace" && !value.trim()) local.value = "Enter a value.";
    if (!code.trim()) local.code = "Enter a code from your authenticator app.";
    setErrors(local);
    if (Object.keys(local).length) return;
    setSaving(true);
    try {
      if (mode === "replace") await setPlatformKey(key.name, value, code);
      else await clearPlatformKey(key.name, code);
      setValue("");
      onDone(mode === "replace" ? `${key.name} saved.` : `${key.name} platform value cleared.`);
    } catch (err) {
      if (err instanceof PlatformApiError && err.fieldErrors) setErrors(err.fieldErrors);
      else setErrors({ form: errorText(err, "Could not save. Try again.") });
      setCode("");
    } finally {
      setSaving(false);
    }
  };

  const fallback =
    key.source === "platform"
      ? "If the server .env has a value for this key, that value is used again; otherwise it becomes not configured."
      : "";

  return (
    <Modal
      onClose={onClose}
      size="sm"
      trapFocus
      title={mode === "replace" ? `Replace ${key.name}` : `Clear ${key.name}`}
      footer={(requestClose) => (
        <>
          <Button type="button" variant="secondary" onClick={requestClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            loading={saving}
            disabled={saving}
            variant={mode === "clear" ? "danger" : "primary"}
          >
            {mode === "replace" ? "Save" : "Clear platform value"}
          </Button>
        </>
      )}
    >
      <form id={formId} onSubmit={submit} className="space-y-4" noValidate>
        {mode === "replace" ? (
          <div className="space-y-1">
            <Input
              id="platform-key-value"
              label="New value"
              name="value"
              type={key.secret ? "password" : "text"}
              autoComplete="off"
              spellCheck={false}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              error={errors.value}
            />
            {key.name === "WEB_PUSH_PRIVATE_KEY" && !value && (
              <Button type="button" variant="secondary" onClick={() => void newPushKey().then(setValue)}>
                Make a key
              </Button>
            )}
            <p className="text-xs text-text-secondary">
              Saved encrypted. It wins over the server .env value and is never shown again.
            </p>
          </div>
        ) : (
          <p className="text-sm">{fallback}</p>
        )}
        <Input
          id="platform-key-code"
          label="Two-factor code"
          name="code"
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          error={errors.code}
        />
        {errors.form && (
          <p role="alert" className="text-sm text-red-600">
            {errors.form}
          </p>
        )}
      </form>
    </Modal>
  );
}
