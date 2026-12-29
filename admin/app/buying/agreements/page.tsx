"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { buying, countText, dayText, plural, quantityText, type Agreement, type OrderTemplate } from "@/lib/buying";
import { useAct, useLoad, useStartOutlet } from "@/lib/useBuying";
import { useAuth } from "@/lib/auth-context";
import { isAdminOrManager } from "@/lib/access";
import { confirmDialog } from "@/lib/dialogs";
import { useOutletFilter } from "@/lib/outlet-context";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import { CardRowMenu } from "@/components/ui/CardList";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Select from "@/components/ui/Select";
import { TableSkeleton } from "@/components/ui/Skeleton";
import CreateButton from "@/components/phone/CreateButton";
import Frame, { Hint } from "@/components/buying/Frame";
import { FormModal } from "@/components/buying/OrderModals";
import { Chip, HEADING, LINK, ListEmpty, Rate, smallText, type Tone } from "@/components/buying/parts";

export default function AgreementsPage() {
  return (
    <Suspense>
      <Agreements />
    </Suspense>
  );
}

const STATE: Record<Agreement["state"], { label: string; tone: Tone }> = {
  running: { label: "Running", tone: "good" },
  later: { label: "Starts later", tone: "warn" },
  over: { label: "Over", tone: "quiet" },
  ended: { label: "Ended", tone: "quiet" },
};

function Agreements() {
  const router = useRouter();
  const show = useSearchParams().get("show") === "templates" ? "templates" : "agreed";
  const { user } = useAuth();
  const manages = isAdminOrManager(user);
  const agreed = show === "agreed";
  const create = agreed ? { label: "New agreement", href: "/buying/agreements/new" } : { label: "New template", href: "/buying/agreements/template" };
  return (
    <Frame
      title="Agreements"
      actions={
        manages ? (
          <CreateButton label={create.label} href={create.href}>
            <Link href={create.href}>
              <Button variant="primary">
                <Plus className="size-4" />
                {create.label}
              </Button>
            </Link>
          </CreateButton>
        ) : undefined
      }
    >
      <div className="mb-4 max-w-sm">
        <SegmentedToggle
          value={show}
          onChange={(v) => router.replace(v === "agreed" ? "/buying/agreements" : "/buying/agreements?show=templates")}
          options={[
            { value: "agreed", label: "Agreed prices" },
            { value: "templates", label: "Order templates" },
          ]}
        />
      </div>
      {agreed ? <Agreed manages={manages} /> : <Templates manages={manages} />}
    </Frame>
  );
}

function Agreed({ manages }: { manages: boolean }) {
  const { data, error, reload } = useLoad(() => buying.agreements(), "agreements");
  const { act } = useAct();
  const [ordering, setOrdering] = useState<Agreement | null>(null);
  if (!data) return error ? <LoadFailed what="agreements" onRetry={reload} /> : <TableSkeleton rows={4} cols={4} />;
  if (!data.length) return <ListEmpty title="No agreed prices yet" text="When a supplier promises a price for a period and a quantity, keep it here and see how much is left." />;
  return (
    <>
      <Hint>A price a supplier promised for a period and a total quantity. Order from it, and see how much is left.</Hint>
      <ul className="space-y-4">
        {data.map((a) => (
          <li key={a.id}>
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className={HEADING}>{a.title || a.number}</h2>
                  <p className={smallText}>
                    <Link href={`/buying/suppliers/${a.supplierId}`} className={LINK}>
                      {a.supplierName}
                    </Link>
                    , {dayText(a.startsOn)} to {dayText(a.endsOn)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Chip tone={STATE[a.state].tone}>{STATE[a.state].label}</Chip>
                  {a.state === "running" && (
                    <Button variant="primary" className="max-md:min-h-11" onClick={() => setOrdering(a)}>
                      Order
                    </Button>
                  )}
                  {manages && (a.state === "running" || a.state === "later") && (
                    <CardRowMenu
                      label={`More actions for ${a.number}`}
                      items={[
                        {
                          label: "End it now",
                          danger: true,
                          onClick: async () => {
                            if (!(await confirmDialog({ message: `End ${a.title || a.number}? Orders already made stay as they are.`, confirmLabel: "End it", destructive: true }))) return;
                            if (await act(() => buying.endAgreement(a.id), "Agreement ended")) reload();
                          },
                        },
                      ]}
                    />
                  )}
                </div>
              </div>
              <ul className="mt-4 space-y-3">
                {a.lines.map((l) => (
                  <li key={l.id}>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
                      <span className="font-semibold text-text-primary dark:text-zinc-100">
                        {l.description}{" "}
                        <span className="font-normal text-text-muted dark:text-zinc-400">
                          <Rate amount={l.price} currency={a.currency} /> for one {l.unitName ?? l.stockUnit ?? "piece"}
                        </span>
                      </span>
                      <span className="tabular-nums">
                        <span className="font-bold">{countText(l.left)}</span> of {countText(l.agreed)} {l.stockUnit} left
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-border-light dark:bg-white/10" role="img" aria-label={`${countText(l.used)} of ${countText(l.agreed)} used`}>
                      <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (l.used / Math.max(1, l.agreed)) * 100)}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
              {a.note && <p className={`mt-3 ${smallText}`}>{a.note}</p>}
            </Card>
          </li>
        ))}
      </ul>
      {ordering && <OrderFromModal a={ordering} onClose={() => setOrdering(null)} />}
    </>
  );
}

function OutletField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { user } = useAuth();
  const { outlets } = useOutletFilter();
  if (user?.role === "branch" || outlets.length < 2) return null;
  return (
    <Select label="Branch that receives" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose a branch</option>
      {outlets.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </Select>
  );
}

function OrderFromModal({ a, onClose }: { a: Agreement; onClose: () => void }) {
  const router = useRouter();
  const start = useStartOutlet();
  const [outlet, setOutlet] = useState(start ? String(start) : "");
  const [counts, setCounts] = useState<Record<number, string>>({});
  return (
    <FormModal
      title={`Order from ${a.title || a.number}`}
      save="Make order"
      done="Order made. Nothing is sent yet."
      onClose={onClose}
      onDone={() => {}}
      submit={async () => {
        const lines = a.lines.flatMap((l) => (Number(counts[l.id]) ? [{ lineId: l.id, quantity: Number(counts[l.id]) }] : []));
        if (!lines.length) return "Enter how many to order.";
        if (lines.some((l) => !Number.isInteger(l.quantity) || l.quantity < 1)) return "Quantities must be whole numbers.";
        const { id } = await buying.orderAgreement(a.id, { ...(outlet ? { outletId: Number(outlet) } : {}), lines });
        router.push(`/buying/orders/${id}`);
      }}
    >
      <OutletField value={outlet} onChange={setOutlet} />
      {a.lines.map((l) => (
        <Input
          key={l.id}
          label={`${l.description}, ${l.unitName ?? l.stockUnit ?? "pieces"} (${countText(Math.floor(l.left / l.unitFactor))} left)`}
          type="number"
          min={0}
          step={1}
          value={counts[l.id] ?? ""}
          onChange={(e) => setCounts((c) => ({ ...c, [l.id]: e.target.value }))}
        />
      ))}
    </FormModal>
  );
}

function Templates({ manages }: { manages: boolean }) {
  const router = useRouter();
  const { data, error, reload } = useLoad(buying.templates, "templates");
  const { act } = useAct();
  const [using, setUsing] = useState<OrderTemplate | null>(null);
  if (!data) return error ? <LoadFailed what="templates" onRetry={reload} /> : <TableSkeleton rows={4} cols={3} />;
  if (!data.length) return <ListEmpty title="No templates yet" text="Keep a list you order again and again, like the Monday flowers, and make the order in one click." />;
  return (
    <>
      <Hint>A list you order again and again. The prices come from the supplier&apos;s price list on the day you order.</Hint>
      <ul className="grid gap-4 md:grid-cols-2">
        {data.map((t) => (
          <li key={t.id}>
            <Card className="h-full">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className={HEADING}>{t.name}</h2>
                  <p className={smallText}>
                    {t.supplierName}, {plural(t.lines.length, "item")}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="primary" className="max-md:min-h-11" onClick={() => setUsing(t)}>
                    Order
                  </Button>
                  {manages && <CardRowMenu
                    label={`More actions for ${t.name}`}
                    items={[
                      { label: "Change", icon: <Pencil className="size-3.5" />, onClick: () => router.push(`/buying/agreements/template?id=${t.id}`) },
                      {
                        label: "Delete",
                        icon: <Trash2 className="size-3.5" />,
                        danger: true,
                        onClick: async () => {
                          if (!(await confirmDialog({ message: `Delete the template "${t.name}"?`, confirmLabel: "Delete template", destructive: true }))) return;
                          if (await act(() => buying.removeTemplate(t.id), "Template deleted")) reload();
                        },
                      },
                    ]}
                  />}
                </div>
              </div>
              <ul className="mt-3 space-y-1 text-sm">
                {t.lines.slice(0, 6).map((l) => (
                  <li key={l.id} className="flex justify-between gap-3">
                    <span className="min-w-0 truncate">{l.name}</span>
                    <span className="shrink-0 text-text-muted dark:text-zinc-400">{l.unitName ? `${countText(l.quantity)} × ${l.unitName}` : quantityText(l.quantity, null, null, l.stockUnit)}</span>
                  </li>
                ))}
                {t.lines.length > 6 && <li className={smallText}>and {t.lines.length - 6} more</li>}
              </ul>
            </Card>
          </li>
        ))}
      </ul>
      {using && <UseTemplateModal t={using} onClose={() => setUsing(null)} />}
    </>
  );
}

function UseTemplateModal({ t, onClose }: { t: OrderTemplate; onClose: () => void }) {
  const router = useRouter();
  const start = useStartOutlet();
  const [outlet, setOutlet] = useState(start ? String(start) : "");
  return (
    <FormModal
      title={`Order "${t.name}"`}
      save="Make order"
      done="Order made. Nothing is sent yet."
      onClose={onClose}
      onDone={() => {}}
      submit={async () => {
        const { id } = await buying.orderTemplate(t.id, outlet ? Number(outlet) : undefined);
        router.push(`/buying/orders/${id}`);
      }}
    >
      <p className="text-sm text-text-muted dark:text-zinc-400">
        Makes an order with {plural(t.lines.length, "item")} for {t.supplierName}. You can change it before you send it.
      </p>
      <OutletField value={outlet} onChange={setOutlet} />
    </FormModal>
  );
}
