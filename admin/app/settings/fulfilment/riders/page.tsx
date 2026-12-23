"use client";

import ActionBar from "@/components/phone/ActionBar";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { getRiderSettings, updateRiderSettings } from "@/lib/api";
import type { RiderSettings, RiderSettingsAnswer } from "@/lib/riders";
import { useOutletFilter } from "@/lib/outlet-context";
import { useRidersOn } from "@/lib/useRiders";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import PageShell from "@/components/ui/PageShell";
import Select from "@/components/ui/Select";
import Toggle from "@/components/ui/Toggle";
import { useToast } from "@/components/ui/Toast";
import SettingsContentSkeleton, { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";

type Key = keyof RiderSettings;
type Draft = { [K in Key]?: RiderSettings[K] | null };

const minutes = (n: number) => (n % 60 ? `${n} minutes` : n === 60 ? "1 hour" : `${n / 60} hours`);
const CHOICES = {
  defaultMode: [
    ["all", "Offer to all online riders"],
    ["area", "Offer to riders who cover the area"],
    ["direct", "Choose the rider"],
  ],
  acceptSeconds: [30, 45, 60, 90, 120, 180, 300, 600].map((n) => [n, n < 60 ? `${n} seconds` : n % 60 ? `${n} seconds` : n === 60 ? "60 seconds" : `${n / 60} minutes`]),
  ifNobody: [
    ["alert", "Tell the staff"],
    ["again", "Offer it again, then tell the staff"],
    ["all", "Offer it to all riders, then tell the staff"],
  ],
  maxRounds: [1, 2, 3, 4, 5].map((n) => [n, n === 1 ? "Once more" : `${n} more times`]),
  maxActiveOrders: [[0, "No limit"], ...[1, 2, 3, 4, 5, 6, 8, 10, 15, 20].map((n) => [n, n === 1 ? "1 order" : `${n} orders`])],
  proof: [
    ["photo_or_otp", "A photo or the customer's code"],
    ["photo", "A photo"],
    ["otp", "The customer's code"],
    ["none", "Nothing"],
  ],
  scheduledLeadMinutes: [0, 15, 30, 45, 60, 90, 120, 180, 240].map((n) => [n, n === 0 ? "When the slot starts" : `${minutes(n)} before`]),
} as Partial<Record<Key, [string | number, string][]>>;

export default function RiderSettingsPage() {
  const ridersOn = useRidersOn();
  const { outlets } = useOutletFilter();
  // null = the whole shop.
  const [scope, setScope] = useState<number | null>(null);
  const [data, setData] = useState<RiderSettingsAnswer | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  useEffect(() => {
    let live = true;
    getRiderSettings(scope ?? undefined)
      .then((d) => {
        if (!live) return;
        setData(d);
        setDraft({});
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [scope, reload]);

  async function save() {
    setSaving(true);
    try {
      setData(await updateRiderSettings(draft, scope ?? undefined));
      setDraft({});
      toast("Saved");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save", "error");
    } finally {
      setSaving(false);
    }
  }

  if (failed) return <SettingsLoadFailed onRetry={() => setReload((k) => k + 1)} />;
  if (!data) return <SettingsContentSkeleton />;

  // What the screen shows: an unsaved change, else what applies now. null in a
  // branch draft = back to the shop's choice.
  const value = <K extends Key>(key: K): RiderSettings[K] => {
    const d = draft[key];
    if (d !== undefined && d !== null) return d as RiderSettings[K];
    if (d === null) return data.shop[key];
    return scope ? data.effective[key] : data.shop[key];
  };
  const own = (key: Key) => scope !== null && (draft[key] !== undefined ? draft[key] !== null : data.branch[key] !== undefined);
  const set = <K extends Key>(key: K, v: RiderSettings[K] | null) => setDraft((d) => ({ ...d, [key]: v }));

  const row = (key: Key, title: string, help: string) => (
    <Row key={key} title={title} help={help} own={own(key)} branch={scope !== null} onReset={() => set(key, null)}>
      {CHOICES[key] ? (
        <Select aria-label={title} value={String(value(key))} onChange={(e) => {
          const pick = CHOICES[key]!.find(([v]) => String(v) === e.target.value);
          if (pick) set(key, pick[0] as never);
        }}>
          {/* A value set through the API that is not in the list still shows. */}
          {!CHOICES[key]!.some(([v]) => v === value(key)) && <option value={String(value(key))}>{String(value(key))}</option>}
          {CHOICES[key]!.map(([v, label]) => (
            <option key={v} value={String(v)}>
              {label}
            </option>
          ))}
        </Select>
      ) : (
        <Toggle label={title} checked={value(key) === true} onChange={(on) => set(key, on as never)} />
      )}
    </Row>
  );

  return (
    <PageShell>
      <div className="space-y-4">
        {!ridersOn && (
          <EmptyState title="Rider accounts are not on for your shop yet" description="These choices are kept and start to work when they are." />
        )}
        <Card>
          <h3 className="mb-1 text-sm font-semibold">Delivery and riders</h3>
          <p className="mb-4 text-xs text-text-faint">
            How orders reach your own riders. Add riders in{" "}
            <Link href="/settings/users" className="text-accent-text hover:underline dark:text-accent">
              Team and roles
            </Link>
            .
          </p>
          <div className="max-w-xs">
            <Select label="Settings for" value={scope ?? ""} onChange={(e) => setScope(e.target.value ? Number(e.target.value) : null)}>
              <option value="">The whole shop</option>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </div>
        </Card>

        <Card>
          <h3 className="mb-1 text-sm font-semibold">Sending an order</h3>
          {row("defaultMode", "Usual way to send", "What is picked when you press Send to a rider. You can change it each time.")}
          {row("acceptEnabled", "Riders accept or decline", "Off: the order is given to the least busy rider straight away.")}
          {row("sendAutomatically", "Send by itself when an order is marked ready", "Off: somebody presses Send to a rider.")}
          {row("scheduledLeadMinutes", "Scheduled orders", "When an order with a time slot goes out by itself.")}
        </Card>

        <Card>
          <h3 className="mb-1 text-sm font-semibold">Accepting</h3>
          {row("acceptSeconds", "Time to accept", "How long a rider has to answer.")}
          {row("ifNobody", "If nobody accepts", "What happens when the time is up or everybody declined.")}
          {value("ifNobody") === "again" && row("maxRounds", "How many more times", "A rider who declined is not asked again.")}
          {row("maxActiveOrders", "Most orders at once per rider", "A rider with this many gets no new offers.")}
          {row("declineReasonRequired", "Ask why when a rider declines", "The reason is shown on the order.")}
          {row("canHandBack", "Riders can hand an order back", "Only before they pick it up. The staff are told.")}
        </Card>

        <Card>
          <h3 className="mb-1 text-sm font-semibold">At the door</h3>
          {row("proof", "Proof of delivery", "What a rider needs before an order is marked as delivered.")}
        </Card>

        <ActionBar>
          <Button variant="primary" onClick={save} disabled={saving || !Object.keys(draft).length} loading={saving} className="w-fit">
            <Check className="-mt-0.5 me-1 inline size-4" />
            Save changes
          </Button>
        </ActionBar>
      </div>
    </PageShell>
  );
}

function Row({ title, help, own, branch, onReset, children }: { title: string; help: string; own: boolean; branch: boolean; onReset: () => void; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 border-t border-border-light py-3.5 first-of-type:border-t-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6 dark:border-white/10">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs text-text-muted">{help}</p>
        {branch && (
          <p className="mt-0.5 text-xs text-text-muted">
            {own ? (
              <>
                Only for this branch.{" "}
                <button type="button" onClick={onReset} className="cursor-pointer font-medium text-accent-text underline underline-offset-2 dark:text-accent">
                  Use the shop&apos;s choice
                </button>
              </>
            ) : (
              "Same as the shop"
            )}
          </p>
        )}
      </div>
      <div className="shrink-0 sm:w-72 sm:[&:has([role=switch])]:w-auto">{children}</div>
    </div>
  );
}
