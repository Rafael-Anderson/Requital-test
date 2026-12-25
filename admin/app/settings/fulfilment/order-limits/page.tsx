"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CalendarDays, Check, Plus } from "lucide-react";
import ActionBar from "@/components/phone/ActionBar";
import NoticeField from "@/components/order-limits/NoticeField";
import SpecialDayModal from "@/components/order-limits/SpecialDayModal";
import SettingsContentSkeleton, { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import PageShell from "@/components/ui/PageShell";
import Select from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { getOrderLimits, removeSpecialDay, saveOrderLimits } from "@/lib/api";
import { confirmDialog } from "@/lib/dialogs";
import { formatMoney } from "@/lib/money";
import { dayName, daysOf, groupDays, noticeText, WAYS, type LimitValues, type OrderLimits, type SpecialDayGroup, type SpecialDayValues, type Way } from "@/lib/order-limits";
import { useOutletFilter } from "@/lib/outlet-context";

const NONE: LimitValues = { maxPerSlot: null, maxPerDay: null, leadMinutes: null, minOrderAmount: null };
const limitsOf = (data: OrderLimits, outletId: number | null, way: Way): LimitValues => {
  const row = data.limits.find((l) => l.outletId === outletId && l.orderType === way);
  return row ? { maxPerSlot: row.maxPerSlot, maxPerDay: row.maxPerDay, leadMinutes: row.leadMinutes, minOrderAmount: row.minOrderAmount } : NONE;
};

export default function OrderLimitsPage() {
  const { outlets } = useOutletFilter();
  const toast = useToast();
  // null = the whole shop.
  const [scope, setScope] = useState<number | null>(null);
  const [data, setData] = useState<OrderLimits | null>(null);
  const [draft, setDraft] = useState<Partial<Record<Way, LimitValues>>>({});
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  // The date being changed; "new" = adding one.
  const [editing, setEditing] = useState<SpecialDayGroup | "new" | null>(null);

  useEffect(() => {
    let live = true;
    getOrderLimits()
      .then((d) => {
        if (!live) return;
        setData(d);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [reload]);

  if (failed) return <SettingsLoadFailed onRetry={() => setReload((k) => k + 1)} />;
  if (!data) return <SettingsContentSkeleton />;

  const values = (way: Way) => draft[way] ?? limitsOf(data, scope, way);
  const set = (way: Way, part: Partial<LimitValues>) => setDraft((d) => ({ ...d, [way]: { ...values(way), ...part } }));
  // What an empty box means, in the box itself.
  const empty = (way: Way, key: keyof LimitValues) => {
    const shop = scope === null ? null : limitsOf(data, null, way)[key];
    if (!shop || Number(shop) === 0) return key === "leadMinutes" ? "None" : key === "minOrderAmount" ? "No minimum" : "No limit";
    return `Shop: ${key === "leadMinutes" ? noticeText(Number(shop)) : key === "minOrderAmount" ? formatMoney(shop, data.currency) : shop}`;
  };

  async function save() {
    setSaving(true);
    try {
      const number = (v: LimitValues): LimitValues => ({ ...v, minOrderAmount: v.minOrderAmount === null || v.minOrderAmount === "" ? null : Number(v.minOrderAmount) });
      setData(await saveOrderLimits({ ...(scope ? { outletId: scope } : {}), delivery: number(values("delivery")), pickup: number(values("pickup")) }));
      setDraft({});
      toast("Saved");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save", "error");
    } finally {
      setSaving(false);
    }
  }

  async function remove(group: SpecialDayGroup) {
    const many = group.from !== group.to;
    if (!(await confirmDialog({ message: `Remove ${group.name ?? (many ? "these dates" : "this date")}? ${many ? "They go" : "It goes"} back to your usual hours and limits.`, confirmLabel: "Remove", destructive: true }))) return;
    try {
      let answer = data;
      for (const day of daysOf(group)) answer = await removeSpecialDay(day, group.outletId);
      setData(answer);
      toast("Removed");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not remove it", "error");
      setReload((k) => k + 1);
    }
  }

  const own = groupDays(data.days, scope, data.today);
  const shared = scope === null ? [] : groupDays(data.days, null, data.today);
  const branch = scope === null ? null : outlets.find((o) => o.id === scope)?.name;

  return (
    <PageShell>
      <div className="space-y-4">
        <Card>
          <h3 className="mb-1 text-sm font-semibold">Order limits</h3>
          <p className="mb-4 text-xs text-text-muted">
            Stop taking orders for a time when you have enough of them. Everything here is off until you fill it in. Orders from marketplaces are never refused, but they do count.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-full max-w-xs">
              <Select
                label="Settings for"
                value={scope ?? ""}
                onChange={(e) => {
                  setScope(e.target.value ? Number(e.target.value) : null);
                  setDraft({});
                }}
              >
                <option value="">The whole shop</option>
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            </div>
            <Link href="/orders/schedule" className="inline-flex min-h-9 items-center gap-1.5 text-sm font-semibold text-accent-text hover:underline max-md:min-h-11 dark:text-accent">
              <CalendarDays className="size-4" aria-hidden="true" />
              See how full each day is
            </Link>
          </div>
          {scope === null && outlets.length > 1 && <p className="mt-3 text-xs text-text-muted">Each branch gets these numbers for itself: 20 a day means 20 a day in every branch.</p>}
          {scope !== null && <p className="mt-3 text-xs text-text-muted">An empty box uses the number of the whole shop. Enter 0 for no limit in {branch ?? "this branch"}.</p>}
        </Card>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {WAYS.map(({ value: way, label }) => {
            const v = values(way);
            const box = (key: "maxPerSlot" | "maxPerDay", title: string) => (
              <Input
                label={title}
                type="number"
                min="0"
                step="1"
                placeholder={empty(way, key)}
                value={v[key] ?? ""}
                onChange={(e) => set(way, { [key]: e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value))) })}
              />
            );
            return (
              // A new key per scope: the unit beside the notice starts from that scope's number.
              <Card key={`${way}-${scope}`} className="space-y-4" data-testid={`limits-${way}`}>
                <h3 className="text-sm font-semibold">{label}</h3>
                {box("maxPerSlot", "Most orders in one time slot")}
                {box("maxPerDay", "Most orders in one day")}
                <div>
                  <NoticeField label="Notice you need" minutes={v.leadMinutes} placeholder={empty(way, "leadMinutes")} onChange={(leadMinutes) => set(way, { leadMinutes })} />
                  <p className="mt-1.5 text-xs text-text-muted">Customers cannot choose a time sooner than this. A product that takes longer can have its own notice, on the product&apos;s page.</p>
                </div>
                <div>
                  <Input
                    label={`Smallest order (${data.currency})`}
                    type="number"
                    min="0"
                    step="any"
                    placeholder={empty(way, "minOrderAmount")}
                    value={v.minOrderAmount ?? ""}
                    onChange={(e) => set(way, { minOrderAmount: e.target.value === "" ? null : e.target.value })}
                  />
                  {way === "delivery" && (
                    <p className="mt-1.5 text-xs text-text-muted">
                      Before the delivery fee and after discounts. An area with its own minimum uses that one: set it in{" "}
                      <Link href="/settings/outlets" className="text-accent-text underline underline-offset-2 dark:text-accent">
                        the branch&apos;s delivery areas
                      </Link>
                      .
                    </p>
                  )}
                </div>
              </Card>
            );
          })}
        </div>

        <Card>
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="mb-1 text-sm font-semibold">Closed and special dates</h3>
              <p className="text-xs text-text-muted">Holidays, or a busy date such as 14 February with its own hours, limits, last time to order and delivery fee.</p>
            </div>
            <Button onClick={() => setEditing("new")}>
              <Plus className="size-4" aria-hidden="true" />
              Add a date
            </Button>
          </div>
          {own.length === 0 && shared.length === 0 && <p className="py-4 text-sm text-text-muted">No special dates yet.</p>}
          <ul className="divide-y divide-border-light dark:divide-white/10">
            {own.map((g) => (
              <DateLine key={g.from} group={g} currency={data.currency}>
                <Button size="sm" onClick={() => setEditing(g)}>
                  Change
                </Button>
                <Button size="sm" onClick={() => void remove(g)}>
                  Remove
                </Button>
              </DateLine>
            ))}
          </ul>
          {shared.length > 0 && (
            <>
              <p className="mb-1 mt-4 text-xs font-semibold text-text-muted">Set for the whole shop</p>
              <ul className="divide-y divide-border-light dark:divide-white/10">
                {shared.map((g) => (
                  <DateLine key={g.from} group={g} currency={data.currency} />
                ))}
              </ul>
            </>
          )}
        </Card>

        <ActionBar on={Object.keys(draft).length > 0}>
          <Button variant="primary" onClick={save} disabled={saving || !Object.keys(draft).length} loading={saving} className="w-fit">
            <Check className="-mt-0.5 me-1 inline size-4" aria-hidden="true" />
            Save changes
          </Button>
        </ActionBar>
      </div>
      {editing && (
        <SpecialDayModal
          group={editing === "new" ? null : editing}
          today={data.today}
          currency={data.currency}
          outletId={scope}
          onClose={() => setEditing(null)}
          onSaved={(answer) => {
            setData(answer);
            toast("Saved");
          }}
        />
      )}
    </PageShell>
  );
}

function summary(v: SpecialDayValues, currency: string): string {
  if (v.closed) return "closed";
  const parts = [
    v.openTime && v.closeTime && `${v.openTime} to ${v.closeTime}`,
    v.maxPerSlot && `${v.maxPerSlot} ${v.maxPerSlot === 1 ? "order" : "orders"} a slot`,
    v.maxPerDay && `${v.maxPerDay} ${v.maxPerDay === 1 ? "order" : "orders"} that day`,
    v.orderBy && `order by ${dayName(v.orderBy.slice(0, 10))} ${v.orderBy.slice(11, 16)}`,
    v.minOrderAmount && Number(v.minOrderAmount) > 0 && `from ${formatMoney(v.minOrderAmount, currency)}`,
    v.feeMode && `${v.feeMode === "extra" ? "delivery fee plus" : "delivery"} ${formatMoney(v.feeAmount, currency)}`,
  ].filter(Boolean);
  return parts.join(", ") || (Object.values(v).every((x) => x === null) ? "as usual" : "open");
}

function DateLine({ group, currency, children }: { group: SpecialDayGroup; currency: string; children?: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-semibold">
          {dayName(group.from)}
          {group.to !== group.from && ` to ${dayName(group.to)}`}
          {group.name && `, ${group.name}`}
        </p>
        <p className="mt-0.5 break-words text-sm text-text-muted">
          Delivery: {summary(group.delivery, currency)}. Pickup: {summary(group.pickup, currency)}.
        </p>
      </div>
      {children && <div className="flex shrink-0 gap-2 max-md:[&>button]:min-h-11 max-md:[&>button]:flex-1">{children}</div>}
    </li>
  );
}
