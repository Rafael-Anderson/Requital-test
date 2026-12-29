"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { localDay, plusDays } from "@/lib/buying";
import { contentProblem, HOME, isBlank, photoUrl, sales, tidy, withoutPrice, type Company, type Quote, type QuoteContent } from "@/lib/company-sales";
import { confirmDialog } from "@/lib/dialogs";
import { useOutletFilter } from "@/lib/outlet-context";
import { useAct } from "@/lib/useBuying";
import { useStaff } from "@/lib/useCompany";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Select from "@/components/ui/Select";
import Textarea from "@/components/ui/Textarea";
import ActionBar from "@/components/phone/ActionBar";
import { PhotoButtons } from "@/components/buying/PhotoField";
import BillSummary from "@/components/company/BillSummary";
import DeliveryFields from "@/components/company/DeliveryFields";
import { FormError } from "@/components/company/Frame";
import QuoteLines from "@/components/company/QuoteLines";
import { HEADING, Section, smallText } from "@/components/company/parts";
import { usePreview } from "@/components/company/usePreview";

// One quote as one document. Nothing reaches the customer from here: sending is its own step.
export default function QuoteForm({ quote, company }: { quote: Quote; company: Company | null }) {
  const router = useRouter();
  const { user } = useAuth();
  const { outlets } = useOutletFilter();
  const staff = useStaff();
  const { act, busy: uploading } = useAct();
  const [title, setTitle] = useState(quote.title ?? "");
  const [personId, setPersonId] = useState(quote.person?.id ?? null);
  const [validUntil, setValidUntil] = useState(quote.validUntil);
  const [seller, setSeller] = useState(quote.salespersonUserId);
  const [outletId, setOutletId] = useState(quote.outletId);
  const [c, setC] = useState<QuoteContent>(quote.content);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { priced, failed } = usePreview(quote.company.id, outletId, c, quote);
  const set = (change: Partial<QuoteContent>) => {
    setDirty(true);
    setC((now) => ({ ...now, ...change }));
  };
  const touch = <T,>(setter: (v: T) => void) => (v: T) => {
    setDirty(true);
    setter(v);
  };
  const currency = priced?.bill?.currency ?? null;

  // A closed tab must not lose an hour of writing without a word.
  useEffect(() => {
    if (!dirty) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirty]);

  async function save(then: "show" | "send") {
    const content = tidy(c);
    const wrong = contentProblem(content) ?? (validUntil ? null : "Choose the last day of the quote.") ?? (then === "send" && !content.lines.some((l) => l.kind === "item") ? "Add at least one item before you send it." : null);
    if (wrong) return setError(wrong);
    const free = withoutPrice(content);
    if (then === "send" && free.length && !(await confirmDialog({ title: "Some items have no price", message: `${free.slice(0, 5).join(", ")}${free.length > 5 ? ` and ${free.length - 5} more` : ""}. The customer would see them as free.`, confirmLabel: "Go on", cancelLabel: "Add prices" }))) return;
    setSaving(true);
    setError(null);
    try {
      await sales.saveQuote(quote.id, { updatedAt: quote.updatedAt, title: title.trim() || null, personId, validUntil, salespersonUserId: seller, outletId, content });
      setDirty(false);
      router.push(`${HOME}/quotes/${quote.id}${then === "send" ? "?send=1" : ""}`);
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "Could not save it");
      setSaving(false);
    }
  }

  const summary = <BillSummary priced={priced} content={c} />;
  const extras = c.lines.filter((l) => l.kind === "item" && l.optional && !isBlank(l)).length;
  const buttons = (
    <>
      <Button type="button" loading={saving} onClick={() => void save("show")}>
        Save
      </Button>
      <Button type="button" variant="primary" disabled={saving} onClick={() => void save("send")}>
        Save and send
      </Button>
    </>
  );

  return (
    <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_21rem]">
      <div className="min-w-0 space-y-5">
        <Card>
          <h2 className={`mb-3 ${HEADING}`}>About the quote</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Title the customer reads" wrapperClassName="sm:col-span-2" value={title} maxLength={190} placeholder="For example: Your wedding, 7 February" onChange={(e) => touch(setTitle)(e.target.value)} />
            {!!company?.people.length && (
              <Select label="For" value={personId ?? ""} onChange={(e) => touch(setPersonId)(Number(e.target.value) || null)}>
                <option value="">{company.name}, nobody in particular</option>
                {company.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.role ? `, ${p.role}` : ""}
                  </option>
                ))}
              </Select>
            )}
            <Input label="Last day" type="date" min={localDay()} value={validUntil} onChange={(e) => touch(setValidUntil)(e.target.value)} />
            {user?.role !== "branch" && outlets.length > 1 && (
              <Select label="Branch that makes it" value={outletId} onChange={(e) => touch(setOutletId)(Number(e.target.value))}>
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            )}
            {(staff?.length ?? 0) > 1 && (
              <Select label="Salesperson" value={seller ?? ""} onChange={(e) => touch(setSeller)(Number(e.target.value) || null)}>
                <option value="">Nobody</option>
                {staff!.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
            {validUntil < plusDays(localDay(), 1) && <p className="text-sm font-medium text-warning-text sm:col-span-2 dark:text-amber-300">The last day is today or over. Choose a later day so the customer has time.</p>}
            <div className="sm:col-span-2">
              <Textarea label="Opening words" rows={3} maxLength={5000} value={c.intro ?? ""} placeholder="A short greeting, or what you talked about" onChange={(e) => set({ intro: e.target.value })} />
            </div>
          </div>
        </Card>

        <Section title="Items">
          <QuoteLines lines={c.lines} onChange={(lines) => set({ lines })} priced={priced?.content ?? null} currency={currency} outletId={outletId} />
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <Checkbox label="Show the customer the discount on each item" checked={c.showDiscounts} onChange={(e) => set({ showDiscounts: e.target.checked })} />
            {extras > 0 && <p className={smallText}>Extras are not in the total. The customer adds them.</p>}
          </div>
        </Section>

        <Card>
          <h2 className={`mb-3 ${HEADING}`}>Delivery</h2>
          <div className="mb-4">
            <SegmentedToggle
              value={c.orderType}
              onChange={(orderType) => set({ orderType })}
              options={[
                { value: "delivery", label: "We deliver" },
                { value: "pickup", label: "They pick it up" },
              ]}
            />
          </div>
          <DeliveryFields value={c} onChange={set} addresses={company?.addresses} pickup={c.orderType === "pickup"} />
          {c.orderType === "delivery" && (
            <div className="mt-4 max-w-xs">
              <Input
                label="Delivery fee"
                type="number"
                min={0}
                step="any"
                value={c.deliveryFee ?? ""}
                placeholder={priced?.bill?.deliveryFeeSource === "zone" && priced.bill.deliveryFee ? String(Number(priced.bill.deliveryFee)) : "From your delivery zones"}
                onChange={(e) => set({ deliveryFee: e.target.value === "" ? null : Number(e.target.value) })}
              />
              <p className="mt-1.5 text-xs text-text-muted max-md:text-sm dark:text-zinc-400">Empty: worked out from your delivery zones.</p>
            </div>
          )}
        </Card>

        <Card>
          <h2 className={`mb-3 ${HEADING}`}>Discount and deposit</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Choice
              label="Discount on everything"
              none="No discount"
              kinds={[
                ["percent", "Percent"],
                ["fixed", "Amount"],
              ]}
              value={c.discount}
              onChange={(discount) => set({ discount })}
            />
            <Choice
              label="Deposit after they accept"
              none="No deposit"
              kinds={[
                ["percent", "Percent of the total"],
                ["amount", "Amount"],
              ]}
              value={c.deposit}
              onChange={(deposit) => set({ deposit })}
            />
          </div>
        </Card>

        <Card>
          <h2 className={`mb-1 ${HEADING}`}>Photos</h2>
          <p className={`mb-3 ${smallText}`}>They show at the top of the quote, up to 12.</p>
          {c.photos.length > 0 && (
            <ul className="mb-4 grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
              {c.photos.map((p, i) => (
                <li key={`${p}${i}`} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element -- the shop's own upload */}
                  <img src={photoUrl(p) ?? ""} alt="" className="aspect-square w-full rounded-xl object-cover" />
                  <button type="button" onClick={() => set({ photos: c.photos.filter((_, n) => n !== i) })} aria-label={`Remove photo ${i + 1}`} className="absolute end-1 top-1 flex size-8 cursor-pointer items-center justify-center rounded-lg bg-white/90 text-text-primary shadow-sm max-md:size-11 dark:bg-zinc-900/90 dark:text-zinc-100">
                    <Trash2 className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <PhotoButtons
            disabled={uploading || c.photos.length >= 12}
            uploadLabel="Choose a photo"
            onFile={(f) =>
              void act(() => sales.photo(f)).then((r) => {
                if (!r) return;
                setDirty(true);
                setC((now) => ({ ...now, photos: [...now.photos, r.url] }));
              })
            }
          />
        </Card>

        <Card>
          <h2 className={`mb-3 ${HEADING}`}>The small print</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Textarea label="Terms the customer accepts" rows={3} maxLength={5000} value={c.terms ?? ""} onChange={(e) => set({ terms: e.target.value })} />
            </div>
            <Input label="Their own order number (PO)" value={c.poNumber ?? ""} maxLength={60} onChange={(e) => set({ poNumber: e.target.value })} />
            <Input label="Note for the order" value={c.note ?? ""} maxLength={500} onChange={(e) => set({ note: e.target.value })} />
          </div>
        </Card>
        <div className="xl:hidden">
          <Section title="The total">{summary}</Section>
        </div>
        <FormError>{error}</FormError>
      </div>

      <aside className="space-y-4 max-xl:hidden xl:sticky xl:top-20">
        <Section title="The total">{summary}</Section>
        {failed && <p className={smallText}>{failed}</p>}
        <FormError>{error}</FormError>
        <div className="flex gap-2 [&>button]:flex-1">{buttons}</div>
      </aside>
      <ActionBar desktop="md:flex md:justify-end md:gap-2 xl:hidden">
        {currency && priced?.bill?.total && (
          <span className="me-auto hidden self-center text-lg font-bold tabular-nums md:inline">
            <Money amount={priced.bill.total} currency={currency} />
          </span>
        )}
        {buttons}
      </ActionBar>
    </div>
  );
}

function Choice<T extends string>({ label, none, kinds, value, onChange }: { label: string; none: string; kinds: [T, string][]; value: { type: T; value: number } | null; onChange: (v: { type: T; value: number } | null) => void }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_7rem] items-end gap-2">
      <Select label={label} value={value?.type ?? ""} onChange={(e) => onChange(e.target.value ? { type: e.target.value as T, value: value?.value ?? 0 } : null)}>
        <option value="">{none}</option>
        {kinds.map(([k, text]) => (
          <option key={k} value={k}>
            {text}
          </option>
        ))}
      </Select>
      {value && <Input label={value.type === "percent" ? "Percent" : "Amount"} type="number" min={0} step="any" value={value.value || ""} onChange={(e) => onChange({ ...value, value: Number(e.target.value) })} />}
    </div>
  );
}
