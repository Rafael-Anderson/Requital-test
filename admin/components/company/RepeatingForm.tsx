"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { localDay, plusDays } from "@/lib/buying";
import { contentProblem, emptyContent, HOME, repeatText, sales, tidy, WEEKDAYS, type QuoteContent, type StandingOrder } from "@/lib/company-sales";
import { useOutletFilter } from "@/lib/outlet-context";
import { useLoad, useStartOutlet } from "@/lib/useBuying";
import { useStaff } from "@/lib/useCompany";
import { useToast } from "@/components/ui/Toast";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Select from "@/components/ui/Select";
import ActionBar from "@/components/phone/ActionBar";
import BillSummary from "@/components/company/BillSummary";
import CompanyPicker from "@/components/company/CompanyPicker";
import DeliveryFields from "@/components/company/DeliveryFields";
import { FormError } from "@/components/company/Frame";
import QuoteLines from "@/components/company/QuoteLines";
import { HEADING, Section, smallText } from "@/components/company/parts";
import { usePreview } from "@/components/company/usePreview";

// What comes back every week or month, written once.
export default function RepeatingForm({ order, company: asked = null }: { order?: StandingOrder; company?: number | null }) {
  const router = useRouter();
  const toast = useToast();
  const { user } = useAuth();
  const { outlets } = useOutletFilter();
  const staff = useStaff();
  const first = useStartOutlet();
  const [companyId, setCompanyId] = useState<number | null>(order?.company.id ?? asked);
  const [personId, setPersonId] = useState(order?.personId ?? null);
  const [outlet, setOutlet] = useState<number | null>(order?.outletId ?? null);
  const [seller, setSeller] = useState<number | null>(order?.salespersonUserId ?? null);
  const [f, setF] = useState({
    name: order?.name ?? "",
    every: order?.every ?? ("week" as "week" | "month"),
    everyCount: String(order?.everyCount ?? 1),
    weekdays: order?.weekdays ?? [1],
    startsOn: order?.startsOn ?? plusDays(localDay(), 1),
    endsOn: order?.endsOn ?? "",
    leadDays: String(order?.leadDays ?? 7),
  });
  const [c, setC] = useState<QuoteContent>(order?.content ?? emptyContent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const outletId = outlet ?? (user?.role === "branch" ? user.outletId : null) ?? first ?? outlets[0]?.id ?? null;
  const { data: company } = useLoad(() => (companyId ? sales.company(companyId) : Promise.resolve(null)), String(companyId));
  const mine = company?.id === companyId ? company : null;
  const { priced } = usePreview(companyId ?? 0, outletId ?? 0, c, null);
  const set = (change: Partial<typeof f>) => setF((now) => ({ ...now, ...change }));
  const setContent = (change: Partial<QuoteContent>) => setC((now) => ({ ...now, ...change }));
  const count = Number(f.everyCount);
  const plan = { every: f.every, everyCount: count, weekdays: f.every === "week" ? f.weekdays : [], startsOn: f.startsOn };

  async function save() {
    const content = tidy(c);
    const lead = Number(f.leadDays);
    const wrong = !companyId
      ? "Choose who it is for."
      : !outletId
        ? "Choose a branch."
        : !f.name.trim()
          ? "Give it a name, such as Lobby flowers."
          : !Number.isInteger(count) || count < 1 || count > 12
            ? "Every how many: enter 1 to 12."
            : f.every === "week" && !f.weekdays.length
              ? "Choose at least one day of the week."
              : !f.startsOn
                ? "Choose the first day."
                : f.endsOn && f.endsOn < f.startsOn
                  ? "The last day is before the first."
                  : !Number.isInteger(lead) || lead < 0 || lead > 30
                    ? "Ask me this many days before: enter 0 to 30."
                    : !content.lines.length
                      ? "Add at least one item."
                      : contentProblem(content);
    if (wrong) return setError(wrong);
    setBusy(true);
    setError(null);
    try {
      await sales.saveRepeating(
        { companyId: companyId!, personId: mine?.people.some((p) => p.id === personId) ? personId : null, outletId: outletId!, name: f.name.trim(), ...plan, endsOn: f.endsOn || null, leadDays: lead, salespersonUserId: seller, content },
        order?.id,
      );
      toast("Saved");
      router.push(`${HOME}/repeating`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save it");
      setBusy(false);
    }
  }
  const button = (
    <Button type="button" variant="primary" loading={busy} onClick={() => void save()}>
      Save
    </Button>
  );
  const summary = <BillSummary priced={companyId ? priced : null} content={c} title="Each time" />;
  return (
    <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_21rem]">
      <div className="min-w-0 space-y-5">
        <Card>
          <h2 className={`mb-3 ${HEADING}`}>Who and what</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {order ? <Input label="Company or person" value={order.company.name} readOnly /> : <CompanyPicker value={companyId} onChange={setCompanyId} />}
            <Input label="Name of this order" value={f.name} maxLength={120} placeholder="For example: Lobby flowers" onChange={(e) => set({ name: e.target.value })} />
            {!!mine?.people.length && (
              <Select label="Person at the company" value={personId ?? ""} onChange={(e) => setPersonId(Number(e.target.value) || null)}>
                <option value="">Nobody in particular</option>
                {mine.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            )}
            {user?.role !== "branch" && outlets.length > 1 && (
              <Select label="Branch that makes it" value={outletId ?? ""} onChange={(e) => setOutlet(Number(e.target.value))}>
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            )}
            {(staff?.length ?? 0) > 1 && (
              <Select label="Salesperson" value={seller ?? ""} onChange={(e) => setSeller(Number(e.target.value) || null)}>
                <option value="">Nobody</option>
                {staff!.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
          </div>
        </Card>
        <Card>
          <h2 className={`mb-3 ${HEADING}`}>When</h2>
          <div className="space-y-4">
            <div className="grid items-end gap-4 sm:grid-cols-2">
              <SegmentedToggle
                value={f.every}
                onChange={(every) => set({ every })}
                options={[
                  { value: "week", label: "Weekly" },
                  { value: "month", label: "Monthly" },
                ]}
              />
              <Input label={f.every === "week" ? "Every how many weeks" : "Every how many months"} type="number" min={1} max={12} step={1} value={f.everyCount} onChange={(e) => set({ everyCount: e.target.value })} />
            </div>
            {f.every === "week" && (
              <fieldset>
                <legend className="mb-1.5 text-[13px] font-medium text-text-secondary dark:text-zinc-400">On these days</legend>
                <div className="flex flex-wrap gap-2">
                  {WEEKDAYS.map((name, i) => {
                    const on = f.weekdays.includes(i + 1);
                    return (
                      <label key={name} className={`inline-flex min-h-9 cursor-pointer items-center rounded-[10px] border px-3 text-sm font-semibold focus-within:ring-[3px] focus-within:ring-accent/30 max-md:min-h-11 ${on ? "border-accent bg-accent text-white" : "border-border text-text-secondary hover:border-accent dark:border-white/15 dark:text-zinc-300"}`}>
                        <input type="checkbox" className="sr-only" checked={on} onChange={() => set({ weekdays: on ? f.weekdays.filter((d) => d !== i + 1) : [...f.weekdays, i + 1].sort() })} />
                        {name}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}
            <div className="grid gap-4 sm:grid-cols-3">
              <Input label="First day" type="date" value={f.startsOn} onChange={(e) => set({ startsOn: e.target.value })} />
              <Input label="Last day (optional)" type="date" min={f.startsOn} value={f.endsOn} onChange={(e) => set({ endsOn: e.target.value })} />
              <Input label="Ask me this many days before" type="number" min={0} max={30} step={1} value={f.leadDays} onChange={(e) => set({ leadDays: e.target.value })} />
            </div>
            {count >= 1 && f.startsOn && (f.every === "month" || f.weekdays.length > 0) && <p className="text-sm font-semibold text-text-primary dark:text-zinc-100">{repeatText(plan)}.</p>}
          </div>
        </Card>
        <Section title="Items each time">
          <QuoteLines plain lines={c.lines} onChange={(lines) => setContent({ lines })} priced={companyId ? (priced?.content ?? null) : null} currency={priced?.bill?.currency ?? null} outletId={outletId ?? undefined} />
        </Section>
        <Card>
          <h2 className={`mb-3 ${HEADING}`}>Delivery</h2>
          <div className="mb-4">
            <SegmentedToggle
              value={c.orderType}
              onChange={(orderType) => setContent({ orderType })}
              options={[
                { value: "delivery", label: "We deliver" },
                { value: "pickup", label: "They pick it up" },
              ]}
            />
          </div>
          <DeliveryFields value={c} onChange={setContent} addresses={mine?.addresses} pickup={c.orderType === "pickup"} noDate />
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Input label="Their own order number (PO)" value={c.poNumber ?? ""} maxLength={80} onChange={(e) => setContent({ poNumber: e.target.value })} />
            <Input label="Note for the order" value={c.note ?? ""} maxLength={500} onChange={(e) => setContent({ note: e.target.value })} />
          </div>
        </Card>
        <div className="xl:hidden">
          <Section title="The total">{summary}</Section>
        </div>
        {order && <p className={smallText}>Days that wait for you are made new with these changes. Orders you confirmed already stay as they are.</p>}
        <FormError>{error}</FormError>
      </div>
      <aside className="space-y-4 max-xl:hidden xl:sticky xl:top-20">
        <Section title="The total">{summary}</Section>
        <FormError>{error}</FormError>
        <div className="[&>button]:w-full">{button}</div>
      </aside>
      <ActionBar desktop="md:flex md:justify-end xl:hidden">{button}</ActionBar>
    </div>
  );
}
