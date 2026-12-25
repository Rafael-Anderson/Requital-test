"use client";

import { useState } from "react";
import { saveSpecialDay } from "@/lib/api";
import { NO_DAY_VALUES, type OrderLimits, type SpecialDayGroup, type SpecialDayValues, type Way } from "@/lib/order-limits";
import Button from "@/components/ui/Button";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import Select from "@/components/ui/Select";

type Kind = "usual" | "closed" | "own";
type Text = Record<Exclude<keyof SpecialDayValues, "closed" | "feeMode">, string>;
interface WayForm {
  kind: Kind;
  feeMode: "" | "fixed" | "extra";
  text: Text;
}

const kindOf = (v: SpecialDayValues): Kind => (v.closed ? "closed" : Object.values(v).every((x) => x === null) ? "usual" : "own");
const toForm = (v: SpecialDayValues): WayForm => {
  const text = Object.fromEntries(
    Object.keys(NO_DAY_VALUES)
      .filter((k) => k !== "closed" && k !== "feeMode")
      .map((k) => [k, String(v[k as keyof SpecialDayValues] ?? "")]),
  ) as Text;
  return { kind: kindOf(v), feeMode: v.feeMode ?? "", text };
};

const number = (text: string) => (text.trim() === "" ? null : Number(text));
// What is sent for one way of ordering. A branch that opens although the whole shop is
// closed says so with closed: false.
function toValues(form: WayForm, branch: boolean): SpecialDayValues {
  if (form.kind === "usual") return NO_DAY_VALUES;
  if (form.kind === "closed") return { ...NO_DAY_VALUES, closed: true };
  const t = form.text;
  return {
    closed: branch ? false : null,
    openTime: t.openTime || null,
    closeTime: t.closeTime || null,
    slotMinutes: number(t.slotMinutes),
    maxPerSlot: number(t.maxPerSlot),
    maxPerDay: number(t.maxPerDay),
    orderBy: t.orderBy || null,
    minOrderAmount: number(t.minOrderAmount),
    feeMode: form.feeMode || null,
    feeAmount: form.feeMode ? number(t.feeAmount) : null,
  };
}

// One date, or a run of dates, that is not like the others: closed, or with its own
// hours, limits, last time to order, minimum and delivery fee.
export default function SpecialDayModal({
  group,
  today,
  currency,
  outletId,
  onClose,
  onSaved,
}: {
  // null = a new one.
  group: SpecialDayGroup | null;
  today: string;
  currency: string;
  outletId: number | null;
  onClose: () => void;
  onSaved: (answer: OrderLimits) => void;
}) {
  const [day, setDay] = useState(group?.from ?? "");
  const [lastDay, setLastDay] = useState(group && group.to !== group.from ? group.to : "");
  const [name, setName] = useState(group?.name ?? "");
  const [forms, setForms] = useState<Record<Way, WayForm>>(() => ({
    delivery: group ? toForm(group.delivery) : { ...toForm(NO_DAY_VALUES), kind: "closed" },
    pickup: group ? toForm(group.pickup) : { ...toForm(NO_DAY_VALUES), kind: "closed" },
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = (way: Way, part: Partial<WayForm>) => setForms((f) => ({ ...f, [way]: { ...f[way], ...part } }));
  const type = (way: Way, key: keyof Text, value: string) => setForms((f) => ({ ...f, [way]: { ...f[way], text: { ...f[way].text, [key]: value } } }));

  async function save(done: () => void) {
    const delivery = toValues(forms.delivery, outletId !== null);
    const pickup = toValues(forms.pickup, outletId !== null);
    if (forms.delivery.kind === "usual" && forms.pickup.kind === "usual") return setError("Choose what is different on this date, for delivery or for pickup.");
    if ((["delivery", "pickup"] as const).some((w) => forms[w].kind === "own" && kindOf({ ...toValues(forms[w], false), closed: null }) === "usual" && outletId === null))
      return setError("Fill in at least one thing that is different on this date.");
    setSaving(true);
    setError(null);
    try {
      const answer = await saveSpecialDay({
        ...(outletId ? { outletId } : {}),
        day,
        ...(lastDay ? { lastDay } : {}),
        name: name.trim() || null,
        delivery,
        pickup,
      });
      onSaved(answer);
      done();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save this date");
      setSaving(false);
    }
  }

  return (
    <Modal title={group ? "Change this date" : "Add a date"} onClose={onClose} tall trapFocus>
      {(close) => (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void save(close);
          }}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {/* The date of an existing one stays: moving it is adding another. */}
            <Input label="Date" type="date" required min={today} value={day} disabled={!!group} onChange={(e) => setDay(e.target.value)} />
            <Input label="Last date (for several days)" type="date" min={day || today} value={lastDay} disabled={!!group} onChange={(e) => setLastDay(e.target.value)} />
            <Input label="Name (customers see it)" placeholder="e.g. Valentine's Day" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          </div>

          {(["delivery", "pickup"] as const).map((way) => {
            const form = forms[way];
            const word = way === "delivery" ? "Delivery" : "Pickup";
            const field = (key: keyof Text, label: string, props: React.ComponentProps<"input"> = {}) => (
              <Input {...props} label={label} value={form.text[key]} onChange={(e) => type(way, key, e.target.value)} />
            );
            return (
              <fieldset key={way} className="space-y-4 rounded-2xl border border-border p-4 dark:border-white/10">
                <legend className="px-1 text-sm font-semibold">{word}</legend>
                <div className="max-w-xs">
                  <Select aria-label={`${word} on this date`} value={form.kind} onChange={(e) => change(way, { kind: e.target.value as Kind })}>
                    <option value="usual">{outletId ? "Same as the whole shop" : "As on any other day"}</option>
                    <option value="closed">Closed</option>
                    <option value="own">Open, with its own rules</option>
                  </Select>
                </div>
                {form.kind === "own" && (
                  <>
                    <p className="text-xs text-text-muted">Leave a box empty to keep it as on any other day. 0 means no limit.</p>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {field("openTime", "Opens", { type: "time" })}
                      {field("closeTime", "Closes", { type: "time" })}
                      {field("maxPerSlot", "Most orders in a time slot", { type: "number", min: 0, step: 1 })}
                      {field("maxPerDay", "Most orders in the day", { type: "number", min: 0, step: 1 })}
                      <Select label="Length of a time slot" value={form.text.slotMinutes} onChange={(e) => type(way, "slotMinutes", e.target.value)}>
                        <option value="">As usual</option>
                        {[30, 60, 90, 120, 180, 240, 360].map((m) => (
                          <option key={m} value={m}>
                            {m < 60 ? `${m} minutes` : m === 60 ? "1 hour" : `${m / 60} hours`}
                          </option>
                        ))}
                        {form.text.slotMinutes && ![30, 60, 90, 120, 180, 240, 360].includes(Number(form.text.slotMinutes)) && <option value={form.text.slotMinutes}>{form.text.slotMinutes} minutes</option>}
                      </Select>
                      {field("orderBy", "Last time to order", { type: "datetime-local" })}
                      {field("minOrderAmount", `Smallest order (${currency})`, { type: "number", min: 0, step: "any" })}
                    </div>
                    {way === "delivery" && (
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Select label="Delivery fee" value={form.feeMode} onChange={(e) => change(way, { feeMode: e.target.value as WayForm["feeMode"] })}>
                          <option value="">As usual</option>
                          <option value="fixed">One fee for every area</option>
                          <option value="extra">Extra on top of the usual fee</option>
                        </Select>
                        {form.feeMode && field("feeAmount", form.feeMode === "fixed" ? `Fee (${currency})` : `Extra (${currency})`, { type: "number", min: 0, step: "any", required: true })}
                      </div>
                    )}
                  </>
                )}
              </fieldset>
            );
          })}

          {error && <InlineErrorMessage>{error}</InlineErrorMessage>}
          <div className="sticky bottom-0 -mx-1 flex justify-end gap-2 bg-surface px-1 py-3 max-md:[&>button]:min-h-[52px] max-md:[&>button]:flex-1 dark:bg-zinc-900">
            <Button type="button" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={saving} disabled={saving || !day}>
              Save
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
