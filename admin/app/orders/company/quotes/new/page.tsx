"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { FilePlus2, Heart, CalendarRange, Gift, LayoutTemplate, Plus, type LucideIcon } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { plural } from "@/lib/buying";
import { HOME, photoUrl, sales, type CompanyKind } from "@/lib/company-sales";
import { useOutletFilter } from "@/lib/outlet-context";
import { useAct, useLoad, useStartOutlet } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Select from "@/components/ui/Select";
import ActionBar from "@/components/phone/ActionBar";
import { FormModal } from "@/components/buying/OrderModals";
import CompanyPicker from "@/components/company/CompanyPicker";
import Frame, { FormError } from "@/components/company/Frame";
import { HEADING, smallText } from "@/components/company/parts";

const ICONS: Record<string, LucideIcon> = { wedding: Heart, weekly: CalendarRange, gifts: Gift };

export default function NewQuotePage() {
  return (
    <Frame title="New quote" back={`${HOME}/quotes`}>
      <Suspense>
        <Start />
      </Suspense>
    </Frame>
  );
}

function Start() {
  const router = useRouter();
  const asked = Number(useSearchParams().get("company")) || null;
  const { user } = useAuth();
  const { outlets } = useOutletFilter();
  const first = useStartOutlet();
  const [companyId, setCompanyId] = useState<number | null>(asked);
  const [outlet, setOutlet] = useState<number | null>(null);
  const [from, setFrom] = useState("blank");
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const { act, busy } = useAct();
  const { data: templates } = useLoad(sales.templates, "templates");
  const { data: company } = useLoad(() => (companyId ? sales.company(companyId) : Promise.resolve(null)), String(companyId));
  const [personId, setPersonId] = useState<number | null>(null);
  const outletId = outlet ?? (user?.role === "branch" ? user.outletId : null) ?? first ?? outlets[0]?.id ?? null;
  const people = company && company.id === companyId ? company.people : [];

  async function start() {
    if (!companyId) return setError("Choose who the quote is for.");
    if (!outletId) return setError("Choose a branch.");
    setError(null);
    const [kind, key] = from.split(":");
    const quote = await act(() =>
      sales.newQuote({ companyId, outletId, personId: people.some((p) => p.id === personId) ? personId : null, ...(kind === "starter" ? { starter: key } : kind === "saved" ? { templateId: Number(key) } : {}) }),
    );
    if (quote) router.push(`${HOME}/quotes/${quote.id}/edit`);
  }

  const tile = (value: string, name: string, about: string, Icon: LucideIcon, photo?: string | null) => (
    <label key={value} className={`flex min-h-20 cursor-pointer items-center gap-3 rounded-2xl border p-3 transition-colors focus-within:ring-[3px] focus-within:ring-accent/30 ${from === value ? "border-accent bg-accent-tint dark:bg-accent/20" : "border-border hover:border-accent dark:border-white/10"}`}>
      <input type="radio" name="from" value={value} checked={from === value} onChange={() => setFrom(value)} className="sr-only" />
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- the shop's own upload
        <img src={photoUrl(photo) ?? ""} alt="" className="size-14 shrink-0 rounded-xl object-cover" />
      ) : (
        <span className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-brand-mint">
          <Icon className="size-6" aria-hidden="true" />
        </span>
      )}
      <span className="min-w-0">
        <span className="block font-semibold text-text-primary dark:text-zinc-100">{name}</span>
        <span className={`line-clamp-2 ${smallText}`}>{about}</span>
      </span>
    </label>
  );

  return (
    <div className="max-w-4xl space-y-5">
      <Card>
        <h2 className={`mb-3 ${HEADING}`}>Who is it for?</h2>
        <div className="grid items-end gap-4 sm:grid-cols-2">
          <CompanyPicker key={added} value={companyId} onChange={setCompanyId} />
          <Button type="button" className="w-fit max-md:min-h-11 max-md:w-full" onClick={() => setAdding(true)}>
            <Plus className="size-4" />
            Somebody new
          </Button>
          {people.length > 0 && (
            <Select label="Person at the company" value={personId ?? ""} onChange={(e) => setPersonId(Number(e.target.value) || null)}>
              <option value="">Nobody in particular</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.role ? `, ${p.role}` : ""}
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
        </div>
      </Card>
      <Card>
        <h2 className={`mb-1 ${HEADING}`}>Start from</h2>
        <p className={`mb-4 ${smallText}`}>Everything can be changed. Save a quote you like as a template, and it shows here too.</p>
        <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <legend className="sr-only">Start from</legend>
          {tile("blank", "An empty quote", "Write it from the start", FilePlus2)}
          {templates?.saved.map((t) => tile(`saved:${t.id}`, t.name, `Your template, ${plural(t.lines, "line")}`, LayoutTemplate, t.photo))}
          {templates?.starters.map((t) => tile(`starter:${t.key}`, t.name, t.about, ICONS[t.key] ?? LayoutTemplate))}
        </fieldset>
      </Card>
      <FormError>{error}</FormError>
      <ActionBar desktop="md:flex">
        <Button type="button" variant="primary" loading={busy} onClick={() => void start()}>
          Write the quote
        </Button>
      </ActionBar>
      {adding && (
        <QuickCompany
          onClose={() => setAdding(false)}
          onAdded={(id) => {
            setCompanyId(id);
            setAdded((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

// Enough to send a quote. The rest can be filled in when they say yes.
function QuickCompany({ onClose, onAdded }: { onClose: () => void; onAdded: (id: number) => void }) {
  const [kind, setKind] = useState<CompanyKind>("company");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  return (
    <FormModal
      title="Somebody new"
      save="Add"
      done={`${name.trim()} added`}
      onClose={onClose}
      onDone={() => {}}
      submit={async () => {
        if (!name.trim()) return "Enter a name.";
        if (!phone.trim()) return "Enter a phone number. A quote cannot become an order without one.";
        onAdded((await sales.saveCompany({ kind, name: name.trim(), phone: phone.trim(), email: email.trim() || null })).id);
      }}
    >
      <SegmentedToggle
        value={kind}
        onChange={setKind}
        options={[
          { value: "company", label: "A company" },
          { value: "person", label: "A person" },
        ]}
      />
      <Input label="Name" value={name} maxLength={190} onChange={(e) => setName(e.target.value)} />
      <Input label="Phone" type="tel" value={phone} maxLength={30} onChange={(e) => setPhone(e.target.value)} />
      <Input label="Email (optional)" type="email" value={email} maxLength={190} onChange={(e) => setEmail(e.target.value)} />
    </FormModal>
  );
}
