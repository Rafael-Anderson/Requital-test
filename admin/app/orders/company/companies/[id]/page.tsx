"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Archive, ArchiveRestore, FilePlus2, Pencil, Plus, ReceiptText, Trash2, Wallet } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { isAdminOrManager } from "@/lib/access";
import { dayText, plural } from "@/lib/buying";
import { HOME, sales, type Company, type CompanyAddress, type CompanyPerson } from "@/lib/company-sales";
import { confirmDialog } from "@/lib/dialogs";
import { useAct, useLoad } from "@/lib/useBuying";
import { useCompanySettings } from "@/lib/useCompany";
import Money from "@/components/Money";
import StatusBadge from "@/components/StatusBadge";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import { CardRowMenu, type CardMenuItem } from "@/components/ui/CardList";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import ActionBar from "@/components/phone/ActionBar";
import { AddressModal, PersonModal } from "@/components/company/CompanyModals";
import CompanyPayModal from "@/components/company/CompanyPayModal";
import Frame from "@/components/company/Frame";
import { InvoiceTable, PaymentTable } from "@/components/company/Lists";
import StatementBox from "@/components/company/StatementBox";
import { Chip, Fact, LINK, NotSet, QuoteChip, Section, smallText, Totals } from "@/components/company/parts";

type Open = "pay" | { person?: CompanyPerson } | { address?: CompanyAddress } | null;

export default function CompanyPage() {
  const id = Number(useParams<{ id: string }>().id);
  const { data, error, reload, setData } = useLoad(() => sales.company(id), String(id));
  if (!data)
    return (
      <Frame title="Company" back={`${HOME}/companies`}>
        {error ? <LoadFailed what="this company" onRetry={reload} /> : <TableSkeleton rows={5} cols={3} />}
      </Frame>
    );
  return <View c={data} setC={setData} reload={reload} />;
}

function View({ c, setC, reload }: { c: Company; setC: (c: Company) => void; reload: () => void }) {
  const { user } = useAuth();
  const manages = isAdminOrManager(user);
  const settings = useCompanySettings();
  const { act, busy } = useAct();
  const [open, setOpen] = useState<Open>(null);
  const [turn, setTurn] = useState(0);
  const key = `${c.id}|${turn}`;
  const { data: quotes } = useLoad(() => sales.quotes({ companyId: c.id }), key);
  const { data: orders } = useLoad(() => sales.orders(c.id), key);
  const { data: invoices, reload: reloadInvoices } = useLoad(() => (manages ? sales.invoices({ companyId: c.id }) : Promise.resolve(null)), key);
  const { data: payments, reload: reloadPayments } = useLoad(() => (manages ? sales.payments({ companyId: c.id }) : Promise.resolve(null)), key);
  const moved = () => {
    reload();
    reloadInvoices();
    reloadPayments();
    setTurn((n) => n + 1);
  };
  const m = c.money;
  const toInvoice = orders?.data.some((o) => o.leftToInvoice) ?? false;

  async function archive() {
    if (!c.archived && !(await confirmDialog({ title: `Archive ${c.name}?`, message: "It leaves the lists. Its quotes, orders and invoices stay, and you can take it out again.", confirmLabel: "Archive", cancelLabel: "Keep it" }))) return;
    const now = await act(() => sales.archive(c.id, !c.archived), c.archived ? "In use again" : "Archived");
    if (now) setC(now);
  }
  async function remove(what: string, work: () => Promise<Company>) {
    if (!(await confirmDialog({ message: `Remove ${what}? Old quotes and orders keep it.`, confirmLabel: "Remove", cancelLabel: "Keep", destructive: true }))) return;
    const now = await act(work, "Removed");
    if (now) setC(now);
  }

  const newQuote = (
    <Link href={`${HOME}/quotes/new?company=${c.id}`} className="contents">
      <Button variant="primary">
        <FilePlus2 className="size-4" />
        New quote
      </Button>
    </Link>
  );
  const pay = manages && (
    <Button onClick={() => setOpen("pay")}>
      <Wallet className="size-4" />
      They paid
    </Button>
  );
  const menu: CardMenuItem[] = [{ label: c.archived ? "Use again" : "Archive", icon: c.archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />, onClick: () => void archive() }];

  return (
    <Frame
      title={c.name}
      back={`${HOME}/companies`}
      under={
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
          {c.archived && <Chip tone="quiet">Archived</Chip>}
          {c.legalName && c.legalName !== c.name && <span className="text-text-secondary dark:text-zinc-300">{c.legalName}</span>}
          {c.trn && <span className="text-text-muted dark:text-zinc-400">Tax number {c.trn}</span>}
        </div>
      }
      actions={
        <>
          <Link href={`${HOME}/companies/${c.id}/edit`}>
            <Button>
              <Pencil className="size-4" />
              Change
            </Button>
          </Link>
          {!c.archived && (
            <span className="contents max-md:hidden">
              {pay}
              {newQuote}
            </span>
          )}
          {manages && <CardRowMenu label="More actions" items={menu} />}
        </>
      }
    >
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0 space-y-5">
          {m && <MoneyCard c={c} money={m} busy={busy} onUse={(currency) => void act(() => sales.useCredit(c.id, currency), "Used for the oldest invoices").then((x) => x !== undefined && moved())} />}
          <Section title="Quotes">
            {!quotes?.data.length ? (
              <p className={smallText}>No quotes yet.</p>
            ) : (
              <Rows
                rows={quotes.data.slice(0, 6).map((q) => ({
                  key: q.id,
                  href: `${HOME}/quotes/${q.id}`,
                  title: q.title ?? q.number,
                  under: `${q.title ? `${q.number}, ` : ""}${dayText(q.updatedAt)}`,
                  amount: q.total === null ? null : <Money amount={q.total} currency={q.currency} />,
                  chip: <QuoteChip q={q} />,
                }))}
              />
            )}
          </Section>
          <Section
            title="Orders"
            action={
              manages && toInvoice ? (
                <Link href={`${HOME}/invoices/new?company=${c.id}`}>
                  <Button size="sm">
                    <ReceiptText className="size-3.5" />
                    Make an invoice
                  </Button>
                </Link>
              ) : undefined
            }
          >
            {!orders?.data.length ? (
              <p className={smallText}>An accepted quote becomes an order and shows here.</p>
            ) : (
              <Rows
                rows={orders.data.slice(0, 8).map((o) => ({
                  key: o.id,
                  href: `/orders/${o.id}`,
                  title: `Order #${o.number}`,
                  under: [o.deliveryDate ? `For ${dayText(o.deliveryDate)}` : dayText(o.createdAt), o.poNumber, o.leftToInvoice ? "not fully invoiced" : null].filter(Boolean).join(", "),
                  amount: <Money amount={o.total} currency={o.currency} />,
                  chip: <StatusBadge status={o.status} />,
                }))}
              />
            )}
          </Section>
          {manages && !!invoices?.data.length && (
            <div>
              <h2 className="mb-3 text-base font-bold text-text-primary dark:text-zinc-50">Invoices</h2>
              <InvoiceTable rows={invoices.data} company={false} />
            </div>
          )}
          {manages && !!payments?.data.length && (
            <div>
              <h2 className="mb-3 text-base font-bold text-text-primary dark:text-zinc-50">Payments</h2>
              <PaymentTable rows={payments.data} company={false} onChanged={moved} />
            </div>
          )}
          {manages && <StatementBox key={turn} company={c} />}
        </div>

        <aside className="min-w-0 space-y-5">
          <Section
            title="People"
            action={
              <Button size="sm" onClick={() => setOpen({ person: undefined })}>
                <Plus className="size-3.5" />
                Add
              </Button>
            }
          >
            {c.people.length === 0 && <p className={smallText}>Who do you talk to? Add their name and email, and quotes go straight to them.</p>}
            <ul className="space-y-1">
              {c.people.map((p) => (
                <Item key={p.id} name={p.name} onChange={() => setOpen({ person: p })} onRemove={() => void remove(p.name, () => sales.removePerson(c.id, p.id))}>
                  {p.role && <span className="block">{p.role}</span>}
                  {p.email && <span className="block break-all">{p.email}</span>}
                  {p.phone && (
                    <span className="block" dir="ltr">
                      {p.phone}
                    </span>
                  )}
                  {p.getsInvoices && <span className="block text-accent-text dark:text-brand-mint">Gets the invoices</span>}
                  {p.account && <span className="block text-accent-text dark:text-brand-mint">Sees {p.seesMoney ? "everything" : "their quotes and orders"} in their shop account</span>}
                  {p.found?.proven && <span className="block font-medium text-warning-text dark:text-amber-300">Has a shop account. Open them to give it access.</span>}
                </Item>
              ))}
            </ul>
          </Section>
          <Section
            title="Addresses"
            action={
              <Button size="sm" onClick={() => setOpen({ address: undefined })}>
                <Plus className="size-3.5" />
                Add
              </Button>
            }
          >
            {c.addresses.length === 0 && <p className={smallText}>Save where you deliver, once, and choose it in every quote.</p>}
            <ul className="space-y-1">
              {c.addresses.map((a) => (
                <Item key={a.id} name={a.label} onChange={() => setOpen({ address: a })} onRemove={() => void remove(a.label, () => sales.removeAddress(c.id, a.id))}>
                  {[a.address, a.area, a.regionName].filter(Boolean).join(", ")}
                  {a.receiverName && <span className="block">For {a.receiverName}</span>}
                </Item>
              ))}
            </ul>
          </Section>
          <Section title="About them">
            <dl className="space-y-3">
              <Fact label="Phone">{c.phone ? <span dir="ltr">{c.phone}</span> : <NotSet />}</Fact>
              <Fact label="Email">{c.email ?? <NotSet />}</Fact>
              <Fact label="Address on invoices">{c.address ?? <NotSet />}</Fact>
              <Fact label="Time to pay">{c.paymentDays !== null ? plural(c.paymentDays, "day") : settings ? `${plural(settings.paymentDays, "day")}, as for everyone` : <NotSet />}</Fact>
              <Fact label="Invoices">{`${(c.invoicePolicy ?? settings?.invoicePolicy) === "delivered" ? "For what was delivered" : "For what was ordered"}${c.monthlyInvoice ? ", one a month" : ""}`}</Fact>
              {c.priceListName && <Fact label="Price list">{c.priceListName}</Fact>}
              {c.salespersonName && <Fact label="Salesperson">{c.salespersonName}</Fact>}
              {c.noReminders && <Fact label="Reminders">None for this company</Fact>}
              {c.notes && <Fact label="Notes">{c.notes}</Fact>}
            </dl>
          </Section>
        </aside>
      </div>
      {!c.archived && (
        <ActionBar desktop="md:hidden">
          <div className="flex w-full gap-2.5 [&_button]:flex-1">
            {pay}
            {newQuote}
          </div>
        </ActionBar>
      )}
      {open === "pay" && <CompanyPayModal company={c} currency={m?.currency ?? "AED"} unused={m?.unused} onClose={() => setOpen(null)} onDone={moved} />}
      {open && typeof open === "object" && "person" in open && <PersonModal company={c} person={open.person} manages={manages} onClose={() => setOpen(null)} onDone={setC} />}
      {open && typeof open === "object" && "address" in open && <AddressModal company={c} address={open.address} onClose={() => setOpen(null)} onDone={setC} />}
    </Frame>
  );
}

function MoneyCard({ c, money: m, busy, onUse }: { c: Company; money: NonNullable<Company["money"]>; busy: boolean; onUse: (currency: string) => void }) {
  const { currency } = m;
  const part = m.limit ? Math.min(1, Math.max(0, m.total) / m.limit) : 0;
  const over = m.limit !== null && m.total > m.limit;
  return (
    <Card>
      <Totals
        rows={[
          { label: "Invoices to be paid", amount: m.invoiced, currency },
          { label: "Orders without an invoice", amount: m.notInvoiced, currency },
          ...(m.unused > 0 ? [{ label: "Their money, not used yet", amount: -m.unused, currency }] : []),
          { label: "They owe you", amount: m.total, currency, strong: true },
        ]}
      />
      {m.limit !== null && (
        <div className="mt-4">
          <div className="h-2 overflow-hidden rounded-full bg-page dark:bg-white/10" aria-hidden="true">
            <div className={`h-full rounded-full ${over ? "bg-[#b3362c]" : "bg-accent"}`} style={{ width: `${part * 100}%` }} />
          </div>
          <p className={`mt-1.5 ${over ? "text-sm font-semibold text-danger-text dark:text-red-300" : smallText}`}>
            {over ? "Over the limit of " : "Limit "}
            <Money amount={m.limit} currency={currency} />
          </p>
        </div>
      )}
      {m.unusedCredit
        .filter((u) => u.amount > 0)
        .map((u) => (
          <div key={u.currency} className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-page px-4 py-3 text-sm dark:bg-white/5">
            <span>
              <Money amount={u.amount} currency={u.currency} /> of {c.name} is on no invoice yet.
            </span>
            {m.invoiced > 0 && (
              <Button size="sm" disabled={busy} onClick={() => onUse(u.currency)}>
                Use it for the oldest invoices
              </Button>
            )}
          </div>
        ))}
    </Card>
  );
}

function Rows({ rows }: { rows: { key: number; href: string; title: string; under: string; amount: React.ReactNode; chip: React.ReactNode }[] }) {
  return (
    <ul className="divide-y divide-border-light dark:divide-white/10">
      {rows.map((r) => (
        <li key={r.key}>
          <Link href={r.href} className="-mx-2 flex min-h-14 items-center justify-between gap-3 rounded-lg px-2 py-2.5 hover:bg-page dark:hover:bg-white/5">
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-text-primary dark:text-zinc-100">{r.title}</span>
              <span className={smallText}>{r.under}</span>
            </span>
            <span className="flex shrink-0 items-center gap-3 text-sm font-semibold tabular-nums max-sm:flex-col max-sm:items-end max-sm:gap-1">
              {r.amount}
              {r.chip}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Item({ name, onChange, onRemove, children }: { name: string; onChange: () => void; onRemove: () => void; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-1 border-t border-border-light py-2.5 first:border-0 dark:border-white/10">
      <div className={`min-w-0 flex-1 ${smallText}`}>
        <button type="button" onClick={onChange} className={`${LINK} cursor-pointer text-start max-md:min-h-11`}>
          {name}
        </button>
        <div className="break-words">{children}</div>
      </div>
      <button type="button" onClick={onRemove} aria-label={`Remove ${name}`} className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-danger-bg hover:text-danger-text max-md:size-11 dark:hover:bg-red-950">
        <Trash2 className="size-4" />
      </button>
    </li>
  );
}
