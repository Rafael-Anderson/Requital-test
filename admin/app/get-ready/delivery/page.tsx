"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createDeliveryZone,
  deleteDeliveryZone,
  getRegions,
  getShop,
  listDeliveryZones,
  listOutlets,
  updateDeliveryZone,
  updateOutlet,
  updateShop,
} from "@/lib/api";
import ActionBar from "@/components/phone/ActionBar";
import BackButton from "@/components/ui/BackButton";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Checkbox from "@/components/ui/Checkbox";
import CurrencySymbol from "@/components/CurrencySymbol";
import FieldErrorMessage from "@/components/ui/FieldErrorMessage";
import LoadFailed from "@/components/ui/LoadFailed";
import PageShell from "@/components/ui/PageShell";
import PageTitle from "@/components/ui/PageTitle";
import Skeleton from "@/components/ui/Skeleton";
import Toggle from "@/components/ui/Toggle";
import { useToast } from "@/components/ui/Toast";
import { SOFT, TITLE } from "@/components/phone/look";
import { mergeBusinessHours, WEEKDAY_LABELS } from "@/lib/business-hours";
import { useUnsavedChangesGuard } from "@/lib/useUnsavedChangesGuard";
import { WEEKDAYS, type BusinessHours, type DeliveryZone, type Outlet, type Region, type Weekday } from "@/lib/types";

const FIELD =
  "h-9 rounded-[10px] border border-border bg-surface px-3 text-sm outline-none transition-shadow focus:border-accent focus:ring-[3px] focus:ring-accent/20 dark:border-white/15 dark:bg-zinc-900 max-md:h-12";

interface Loaded {
  outlet: Outlet;
  outlets: number;
  currency: string;
  regionLabel: string;
  regions: Region[];
  zones: DeliveryZone[];
}

// A zone this page can show as one ticked row: it covers exactly one region. Anything else was
// drawn or grouped by hand on the outlet's own page and is left alone here.
function regionOf(zone: DeliveryZone): number | null {
  return zone.regions?.length === 1 && !zone.radiusKm ? zone.regions[0].id : null;
}

function sameEveryDay(hours: BusinessHours): boolean {
  const open = WEEKDAYS.filter((d) => !hours[d].closed);
  return open.every((d) => hours[d].open === hours[open[0]].open && hours[d].close === hours[open[0]].close);
}

// Everything a new shop needs to decide about delivery, on one page: which areas, what each
// costs, which days and hours, and whether customers may collect. The full settings stay where
// they are (the outlet's page, Settings > Delivery); this writes the same things.
export default function GetReadyDeliveryPage() {
  const router = useRouter();
  const toast = useToast();
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);

  // Fee as typed, by region. A region without an entry is not delivered to.
  const [fees, setFees] = useState<Record<number, string>>({});
  const [days, setDays] = useState<Weekday[]>([...WEEKDAYS]);
  const [from, setFrom] = useState("09:00");
  const [to, setTo] = useState("18:00");
  const [mixedHours, setMixedHours] = useState(false);
  const [collect, setCollect] = useState(false);
  const [errors, setErrors] = useState<{ areas?: string; hours?: string; save?: string; fee?: Record<number, string> }>({});
  const [saving, setSaving] = useState(false);
  const lastFee = useRef("");

  // Nothing to warn about until something was changed.
  const nothingToLose = useRef(true);
  useUnsavedChangesGuard(nothingToLose);

  useEffect(() => {
    let live = true;
    (async () => {
      const [outlets, regions, shop] = await Promise.all([listOutlets(), getRegions(), getShop()]);
      const outlet = outlets.find((o) => o.active) ?? outlets[0];
      if (!outlet) throw new Error("no outlet");
      const zones = await listDeliveryZones(outlet.id);
      if (!live) return;
      const hours = mergeBusinessHours(shop.deliveryHours);
      const open = WEEKDAYS.filter((d) => !hours[d].closed);
      setMixedHours(!sameEveryDay(hours));
      setDays(open);
      if (open.length) {
        setFrom(hours[open[0]].open);
        setTo(hours[open[0]].close);
      }
      const known: Record<number, string> = {};
      for (const zone of zones) {
        const id = regionOf(zone);
        if (id && zone.isActive) known[id] = String(Number(zone.fee));
      }
      setFees(known);
      lastFee.current = Object.values(known).at(-1) ?? "";
      setCollect(outlet.pickupEnabled);
      setData({
        outlet,
        outlets: outlets.length,
        currency: shop.currency,
        regionLabel: regions.country?.regionLabel ?? "Region",
        regions: regions.regions,
        zones,
      });
      setFailed(false);
    })().catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [round]);

  function toggleRegion(id: number, on: boolean) {
    setErrors({});
    setFees((prev) => {
      const next = { ...prev };
      if (on) next[id] = lastFee.current;
      else delete next[id];
      return next;
    });
  }

  function typeFee(id: number, value: string) {
    lastFee.current = value;
    setErrors({});
    setFees((prev) => ({ ...prev, [id]: value }));
  }

  async function save() {
    if (!data) return;
    const { outlet, regions, zones } = data;
    const chosen = regions.filter((r) => fees[r.id] !== undefined);
    const drawn = zones.filter((z) => regionOf(z) === null && z.isActive).length > 0;
    const fee: Record<number, string> = {};
    for (const r of chosen) {
      const amount = Number(fees[r.id]);
      if (fees[r.id].trim() === "" || !Number.isFinite(amount) || amount < 0) fee[r.id] = "Write what delivery costs here. Use 0 for free.";
    }
    const delivers = chosen.length > 0 || drawn;
    const areas = !delivers && !collect ? "Tick at least one area, or let customers collect." : undefined;
    const hours = !mixedHours && days.length === 0 ? "Choose at least one day." : !mixedHours && from >= to ? "The end time must be later than the start time." : undefined;
    if (areas || hours || Object.keys(fee).length) {
      setErrors({ areas, hours, fee });
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      const mine = new Map(zones.map((z) => [regionOf(z), z] as const).filter(([id]) => id !== null));
      for (const r of chosen) {
        const body = { fee: Number(fees[r.id]), isActive: true };
        const zone = mine.get(r.id);
        if (!zone) await createDeliveryZone(outlet.id, { ...body, name: r.nameEn, regionIds: [r.id] });
        else if (Number(zone.fee) !== body.fee || !zone.isActive) await updateDeliveryZone(outlet.id, zone.id, body);
      }
      if (!mixedHours) {
        const week = Object.fromEntries(WEEKDAYS.map((d) => [d, { open: from, close: to, closed: !days.includes(d) }])) as BusinessHours;
        await updateShop({ deliveryHours: week, pickupHours: week });
      }
      await updateOutlet(outlet.id, { deliveryEnabled: delivers, pickupEnabled: collect });
      for (const [id, zone] of mine) if (fees[id!] === undefined && zone.isActive) await deleteDeliveryZone(outlet.id, zone.id);
      nothingToLose.current = true;
      toast(delivers ? "Delivery is on" : "Saved. Customers can collect their orders");
      router.push("/");
    } catch (err) {
      setErrors({ save: err instanceof Error ? err.message : "Could not save. Try again." });
      setSaving(false);
      // Part of it may be saved: read the zones again so a second try does not add one twice.
      listDeliveryZones(outlet.id)
        .then((fresh) => setData((d) => d && { ...d, zones: fresh }))
        .catch(() => {});
    }
  }

  const others = data?.zones.filter((z) => regionOf(z) === null) ?? [];

  return (
    <PageShell variant="form">
      <BackButton href="/" />
      <PageTitle className="mb-1 text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50" phone="Delivery">
        Set up delivery
      </PageTitle>
      <p className={`mb-5 max-w-xl text-[15px] ${SOFT}`}>Tick the areas you deliver to and write what each one costs the customer. You can change all of this later.</p>

      {!data ? (
        failed ? (
          <Card>
            <LoadFailed what="your delivery settings" onRetry={() => setRound((n) => n + 1)} />
          </Card>
        ) : (
          <div role="status" aria-label="Loading your delivery settings" className="space-y-4">
            <Skeleton className="h-[380px] w-full rounded-[18px]" />
            <Skeleton className="h-[200px] w-full rounded-[18px]" />
          </div>
        )
      ) : (
        <div className="space-y-4" onChange={() => (nothingToLose.current = false)}>
          {data.outlets > 1 && (
            <p className={`text-sm ${SOFT}`}>
              This is for {data.outlet.name}. Your other branches have their own areas under{" "}
              <Link href="/settings/outlets" className="font-semibold text-accent-text underline dark:text-accent">
                Outlets
              </Link>
              .
            </p>
          )}
          <Card>
            <h2 className={`text-base font-bold ${TITLE}`}>Where do you deliver?</h2>
            {data.regions.length === 0 ? (
              <p className={`mt-1 text-[15px] ${SOFT}`}>
                We have no list of areas for your country.{" "}
                <Link href={`/settings/outlets/${data.outlet.id}/edit`} className="font-semibold text-accent-text underline dark:text-accent">
                  Draw your area on the map
                </Link>{" "}
                instead.
              </p>
            ) : (
              <ul className="mt-2">
                {data.regions.map((r) => {
                  const on = fees[r.id] !== undefined;
                  return (
                    <li key={r.id} className="border-t border-border-light first:border-t-0 dark:border-white/10">
                      <div className="flex min-h-[60px] items-center gap-3 md:min-h-[52px]">
                        <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3">
                          <Checkbox checked={on} onChange={(e) => toggleRegion(r.id, e.target.checked)} />
                          <span className={`min-w-0 text-base md:text-[15px] ${on ? `font-bold ${TITLE}` : `font-medium ${SOFT}`}`}>{r.nameEn}</span>
                        </label>
                        {on && (
                          <span className="flex shrink-0 items-center gap-2">
                            <span className={`text-sm ${SOFT}`}>{data.currency === "AED" ? <CurrencySymbol code="AED" /> : data.currency}</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={`Delivery fee for ${r.nameEn}`}
                              aria-invalid={!!errors.fee?.[r.id]}
                              placeholder="Fee"
                              value={fees[r.id]}
                              onChange={(e) => typeFee(r.id, e.target.value)}
                              className={`${FIELD} w-24 text-end tabular-nums`}
                            />
                          </span>
                        )}
                      </div>
                      {errors.fee?.[r.id] && (
                        <div className="pb-2.5">
                          <FieldErrorMessage message={errors.fee[r.id]} />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {errors.areas && <FieldErrorMessage message={errors.areas} />}
            {others.length > 0 && (
              <p className={`mt-3 text-sm ${SOFT}`}>
                Also set: {others.map((z) => z.name).join(", ")}.{" "}
                <Link href={`/settings/outlets/${data.outlet.id}/edit`} className="font-semibold text-accent-text underline dark:text-accent">
                  Change these
                </Link>
              </p>
            )}
          </Card>

          <Card>
            <h2 className={`text-base font-bold ${TITLE}`}>When?</h2>
            {mixedHours ? (
              <p className={`mt-1 text-[15px] ${SOFT}`}>
                Your hours are different from day to day.{" "}
                <Link href="/settings/fulfilment/delivery" className="font-semibold text-accent-text underline dark:text-accent">
                  Change them in Delivery settings
                </Link>
                .
              </p>
            ) : (
              <>
                <div role="group" aria-label="Days" className="mt-3 flex flex-wrap gap-2">
                  {WEEKDAYS.map((day) => {
                    const on = days.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        aria-pressed={on}
                        aria-label={WEEKDAY_LABELS[day]}
                        onClick={() => {
                          setErrors({});
                          nothingToLose.current = false;
                          setDays((prev) => (on ? prev.filter((d) => d !== day) : [...prev, day]));
                        }}
                        className={`min-h-11 min-w-[52px] cursor-pointer rounded-[12px] border px-3 text-sm font-semibold transition-colors md:min-h-9 ${
                          on ? "border-accent bg-accent text-white" : "border-border text-text-secondary dark:border-white/15 dark:text-zinc-300"
                        }`}
                      >
                        {WEEKDAY_LABELS[day].slice(0, 3)}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-4 flex items-center gap-3">
                  <input type="time" aria-label="First delivery time" value={from} onChange={(e) => setFrom(e.target.value)} className={`${FIELD} max-md:min-w-0 max-md:flex-1`} />
                  <span className={`text-sm ${SOFT}`}>to</span>
                  <input type="time" aria-label="Last delivery time" value={to} onChange={(e) => setTo(e.target.value)} className={`${FIELD} max-md:min-w-0 max-md:flex-1`} />
                </div>
                {errors.hours && <FieldErrorMessage message={errors.hours} />}
              </>
            )}
          </Card>

          <Card>
            <div className="flex min-h-11 items-center justify-between gap-4">
              <div>
                <h2 className={`text-base font-bold ${TITLE}`}>Customers can also collect</h2>
                <p className={`text-sm ${SOFT}`}>They choose a time and pick the order up from you, in the same hours.</p>
              </div>
              <Toggle checked={collect} onChange={(on) => {
                  nothingToLose.current = false;
                  setCollect(on);
                }} label="Customers can also collect" />
            </div>
          </Card>

          {errors.save && <FieldErrorMessage message={errors.save} />}
          {(errors.fee && Object.keys(errors.fee).length > 0) || errors.areas || errors.hours ? (
            <p role="alert" className="text-sm font-semibold text-red-600 md:text-end dark:text-red-400">
              Something above still needs an answer.
            </p>
          ) : null}
          <ActionBar desktop="md:flex md:justify-end">
            <Button variant="primary" onClick={() => void save()} disabled={saving} loading={saving}>
              Save delivery
            </Button>
          </ActionBar>
        </div>
      )}
    </PageShell>
  );
}
