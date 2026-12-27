"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import PlatformKeysCard from "@/components/platform/PlatformKeysCard";
import PlatformSwitchesCard from "@/components/platform/PlatformSwitchesCard";
import { getPlatformSettings, type PlatformSettings } from "@/lib/platform-api";

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        void navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-200"
      aria-label="Copy"
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
    </button>
  );
}

export default function PlatformSettingsPage() {
  const [settings, setSettings] = useState<PlatformSettings | null>(null);

  useEffect(() => {
    getPlatformSettings().then(setSettings);
  }, []);

  if (!settings) return <div className="text-slate-400">Loading...</div>;

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold text-slate-100">Platform settings</h1>

      <PlatformSwitchesCard />

      <PlatformKeysCard />

      <div className="rounded-2xl border border-slate-800 bg-platform-surface p-6">
        <h2 className="mb-4 text-sm font-bold uppercase tracking-wide text-slate-400">
          Webhook URLs
        </h2>
        <p className="mb-4 text-xs text-slate-500">
          Paste these into each provider&apos;s dashboard. Never share the accompanying webhook
          secret outside this deployment&apos;s own env vars.
        </p>
        <div className="space-y-2">
          {Object.entries(settings.webhookUrls).map(([name, url]) => (
            <div
              key={name}
              className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-platform-bg px-3 py-2"
            >
              <div className="max-md:min-w-0">
                <div className="text-xs font-semibold uppercase text-slate-500">{name}</div>
                <div className="font-mono text-sm text-slate-200 max-md:break-all">{url}</div>
              </div>
              <CopyButton value={url} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
