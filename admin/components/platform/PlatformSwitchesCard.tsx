"use client";

import { useEffect, useState } from "react";
import { listPlatformSwitches, setPlatformSwitch, type PlatformSwitch } from "@/lib/platform-api";
import { confirmDialog } from "@/lib/dialogs";
import LoadFailed from "@/components/ui/LoadFailed";
import Toggle from "@/components/ui/Toggle";
import { useToast } from "@/components/ui/Toast";

// Platform admin > Settings: what is on or off for every shop at once. Each change asks
// first and goes to the audit log.
export default function PlatformSwitchesCard() {
  const toast = useToast();
  const [items, setItems] = useState<PlatformSwitch[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    listPlatformSwitches()
      .then((d) => live && (setItems(d), setFailed(false)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [nonce]);

  async function change(item: PlatformSwitch, enabled: boolean) {
    const ok = await confirmDialog({
      title: `Turn ${enabled ? "on" : "off"}: ${item.title}?`,
      message: item.description,
      confirmLabel: enabled ? "Turn on" : "Turn off",
    });
    if (!ok) return;
    setBusy(true);
    try {
      setItems(await setPlatformSwitch(item.name, enabled));
      toast(`${item.title} is ${enabled ? "on" : "off"}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-platform-surface p-6 max-md:p-4" data-testid="platform-switches">
      <h2 className="mb-1 text-sm font-bold text-slate-200">Switches for every shop</h2>
      <p className="mb-4 text-xs text-slate-400 max-md:text-sm">Off until you turn them on. Every change is in the audit log.</p>
      {failed && !items ? (
        <LoadFailed what="the switches" onRetry={() => setNonce((n) => n + 1)} />
      ) : !items ? (
        <div role="status" className="text-sm text-slate-400">
          Loading...
        </div>
      ) : (
        <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800">
          {items.map((item) => (
            <li key={item.name} className="flex items-start justify-between gap-4 p-4">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-100">{item.title}</div>
                <p id={`switch-${item.name}`} className="mt-1 text-xs text-slate-400 max-md:text-sm">
                  {item.description}
                </p>
                {item.updatedAt && (
                  <p className="mt-1 text-xs text-slate-500">
                    Last changed {new Date(item.updatedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                    {item.updatedBy ? ` by ${item.updatedBy}` : ""}
                  </p>
                )}
              </div>
              <Toggle
                label={item.title}
                describedBy={`switch-${item.name}`}
                checked={item.enabled}
                disabled={busy}
                onChange={(on) => void change(item, on)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
