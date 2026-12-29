"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Download, FileUp, Mail, MessageCircleQuestion, StickyNote, Pencil, Phone, Plus, Trash2 } from "lucide-react";
import { deleteSupplierContact, getSupplier } from "@/lib/api";
import { buying, countText, dayText, paperUrl, plural, type SupplierPrice, type SupplierScore, unitText } from "@/lib/buying";
import { useAct, useBuyingItems, useLoad } from "@/lib/useBuying";
import { useAuth } from "@/lib/auth-context";
import { isAdminOrManager } from "@/lib/access";
import { confirmDialog, promptDialog } from "@/lib/dialogs";
import type { SupplierContact } from "@/lib/types";
import Button from "@/components/ui/Button";
import { CardRowMenu } from "@/components/ui/CardList";
import LoadFailed from "@/components/ui/LoadFailed";
import Modal from "@/components/ui/Modal";
import { TableSkeleton } from "@/components/ui/Skeleton";
import Money from "@/components/Money";
import StatusBadge from "@/components/StatusBadge";
import SupplierContactFormModal from "@/components/SupplierContactFormModal";
import SupplierFormModal from "@/components/SupplierFormModal";
import Frame from "@/components/buying/Frame";
import NoteModal from "@/components/buying/NoteModal";
import { ComplaintModal } from "@/components/buying/OrderModals";
import PrivatePhoto from "@/components/buying/PrivatePhoto";
import { countryName, DetailsModal, ImportPricesModal, PriceModal, type PriceStart } from "@/components/buying/SupplierModals";
import { Chip, Fact, LINK, NoteList, NotSet, Rate, Section, smallText } from "@/components/buying/parts";

type Open = "edit" | "details" | "note" | "import" | "complaint" | { price: SupplierPrice } | { add: PriceStart | undefined } | { contact: SupplierContact | null } | { photo: number } | null;
const ICON = "flex size-8 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-page max-md:size-11 dark:hover:bg-white/10";

export default function BuyingSupplierPage() {
  const id = Number(useParams<{ id: string }>().id);
  const router = useRouter();
  const { user } = useAuth();
  const manages = isAdminOrManager(user);
  const { data: s, error, reload } = useLoad(() => getSupplier(id), String(id));
  const { data: more, error: moreError, reload: reloadMore } = useLoad(() => buying.supplier(id), String(id));
  const { data: score, reload: reloadScore } = useLoad(() => buying.score(id), String(id));
  const { data: complaints, reload: reloadComplaints } = useLoad(() => buying.complaints(id), String(id));
  const { byId } = useBuyingItems();
  const { act } = useAct();
  const [open, setOpen] = useState<Open>(null);

  if (!s || !more)
    return (
      <Frame title="Supplier" back="/buying/suppliers">
        {error || moreError ? <LoadFailed what="this supplier" onRetry={error ? reload : reloadMore} /> : <TableSkeleton rows={5} cols={4} />}
      </Frame>
    );

  const d = more.detail;
  const listed = new Set(more.prices.map((p) => p.ingredientId));
  const unlisted = s.items.filter((i) => !listed.has(i.ingredientId));

  return (
    <Frame
      title={s.name}
      back="/buying/suppliers"
      under={
        s.status !== "active" ? (
          <div className="mt-1.5">
            <StatusBadge status={s.status} />
          </div>
        ) : undefined
      }
      actions={
        <>
          {s.status === "active" && (
            <Button variant="primary" onClick={() => router.push(`/buying/orders/new?supplier=${id}`)}>
              <Plus className="size-4" />
              New order
            </Button>
          )}
          <CardRowMenu
            label="More actions"
            items={[
              ...(manages ? [{ label: "Edit supplier", icon: <Pencil className="size-3.5" />, onClick: () => setOpen("edit") }] : []),
              ...(manages ? [{ label: "Add a note", icon: <StickyNote className="size-3.5" />, onClick: () => setOpen("note") }] : []),
              { label: "Write down a complaint", icon: <MessageCircleQuestion className="size-3.5" />, onClick: () => setOpen("complaint") },
            ]}
          />
        </>
      }
    >
      <div className="space-y-5">
        <NoteList
          notes={more.notes}
          onRemove={
            manages
              ? async (n) => {
                  if (!(await confirmDialog({ message: `Remove the note "${n.text}"?`, confirmLabel: "Remove note", destructive: true }))) return;
                  if (await act(() => buying.removeNote(n.id), "Note removed")) reloadMore();
                }
              : undefined
          }
        />
        {score && <Score score={score} />}

        <Section
          title="Price list"
          action={
            <div className="flex flex-wrap gap-2 max-md:w-full max-md:[&>button]:min-h-11 max-md:[&>button]:flex-1">
              <Button onClick={() => void act(() => buying.exportPrices(id))}>
                <Download className="size-4" />
                {more.prices.length ? "Export" : "Template"}
              </Button>
              {manages && (
                <>
                  <Button onClick={() => setOpen("import")}>
                    <FileUp className="size-4" />
                    Import
                  </Button>
                  <Button variant="primary" onClick={() => setOpen({ add: undefined })}>
                    <Plus className="size-4" />
                    Add price
                  </Button>
                </>
              )}
            </div>
          }
        >
          {more.prices.length === 0 ? (
            <p className={smallText}>No prices yet. With a price list, every order fills in its own prices.</p>
          ) : (
            <Prices
              prices={more.prices}
              manages={manages}
              onEdit={(price) => setOpen({ price })}
              onRemove={async (p) => {
                if (!(await confirmDialog({ message: `Remove this price of ${p.itemName}?`, confirmLabel: "Remove price", destructive: true }))) return;
                if (await act(() => buying.removePrice(id, p.id), "Price removed")) reloadMore();
              }}
            />
          )}
          {unlisted.length > 0 && (
            <div className="mt-4 border-t border-border-light pt-4 dark:border-white/10">
              <p className={`mb-2 ${smallText}`}>Also bought here, without a list price:</p>
              <ul className="flex flex-wrap gap-2">
                {unlisted.map((i) => (
                  <li key={i.id} className="flex items-center gap-2 rounded-xl border border-border py-1.5 pe-1.5 ps-3 text-sm dark:border-white/10">
                    <span>
                      <span className="font-semibold">{i.ingredientName}</span>
                      {i.unitCost !== null && i.currency && (
                        <span className="text-text-muted dark:text-zinc-400">
                          , last cost <Rate amount={i.unitCost} currency={i.currency} />
                        </span>
                      )}
                    </span>
                    {manages && (
                      <Button size="sm" className="max-md:min-h-11" onClick={() => setOpen({ add: { ingredientId: i.ingredientId, price: i.unitCost, supplierSku: i.supplierSku, leadTimeDays: i.leadTimeDays } })}>
                        Add price
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Section>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Section
            title="Tax and payment details"
            action={
              manages ? (
                <Button size="sm" onClick={() => setOpen("details")}>
                  <Pencil className="size-3.5" />
                  Change
                </Button>
              ) : undefined
            }
          >
            <dl className="grid grid-cols-2 gap-4">
              <Fact label="Tax number (TRN)">{d.taxNumber ?? <NotSet />}</Fact>
              <Fact label="Country">{d.countryCode ? countryName(d.countryCode) : <NotSet />}</Fact>
              <Fact label="Pay within">{d.paymentDays === null ? <NotSet /> : plural(d.paymentDays, "day")}</Fact>
              <Fact label="Address">{d.address ? <span className="whitespace-pre-line">{d.address}</span> : <NotSet />}</Fact>
              {manages && (
                <>
                  <Fact label="Bank">{d.bankName ?? <NotSet />}</Fact>
                  <Fact label="Name on the account">{d.accountName ?? <NotSet />}</Fact>
                  <Fact label="IBAN or account number">{d.iban ? <span className="break-all">{d.iban}</span> : <NotSet />}</Fact>
                  <Fact label="SWIFT">{d.swift ?? <NotSet />}</Fact>
                </>
              )}
            </dl>
          </Section>

          <Section
            title="People"
            action={
              manages ? (
                <Button size="sm" onClick={() => setOpen({ contact: null })}>
                  <Plus className="size-3.5" />
                  Add person
                </Button>
              ) : undefined
            }
          >
            {s.contacts.length === 0 ? (
              <p className={smallText}>Nobody yet. Add the person who gets your orders, with their email.</p>
            ) : (
              <ul className="divide-y divide-border-light dark:divide-white/10">
                {s.contacts.map((c) => (
                  <li key={c.id} className="flex items-start justify-between gap-2 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="font-semibold text-text-primary dark:text-zinc-100">
                        {c.name}
                        {c.isPrimary && <span className="ms-2 text-xs font-bold text-accent-text dark:text-brand-mint">Gets the orders</span>}
                      </p>
                      {c.role && <p className="text-text-muted dark:text-zinc-400">{c.role}</p>}
                      {c.email && (
                        <a href={`mailto:${c.email}`} className={`flex min-h-6 items-center gap-1.5 truncate max-md:min-h-11 ${LINK}`}>
                          <Mail className="size-3.5 shrink-0" aria-hidden="true" />
                          {c.email}
                        </a>
                      )}
                      {c.phone && (
                        <a href={`tel:${c.phone}`} className={`flex min-h-6 items-center gap-1.5 max-md:min-h-11 ${LINK}`}>
                          <Phone className="size-3.5 shrink-0" aria-hidden="true" />
                          {c.phone}
                        </a>
                      )}
                    </div>
                    {manages && (
                      <div className="flex shrink-0">
                        <button type="button" onClick={() => setOpen({ contact: c })} aria-label={`Edit ${c.name}`} className={ICON}>
                          <Pencil className="size-4" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!(await confirmDialog({ message: `Remove ${c.name}?`, confirmLabel: "Remove", destructive: true }))) return;
                            await act(() => deleteSupplierContact(id, c.id), "Removed");
                            reload();
                          }}
                          aria-label={`Remove ${c.name}`}
                          className={ICON}
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section
            title="Complaints"
            action={
              <Button size="sm" onClick={() => setOpen("complaint")}>
                <Plus className="size-3.5" />
                Add complaint
              </Button>
            }
          >
            {!complaints?.complaints.length ? (
              <p className={smallText}>None. Late, broken or wrong goods are written down here with a photo.</p>
            ) : (
              <ul className="divide-y divide-border-light dark:divide-white/10">
                {complaints.complaints.map((c) => (
                  <li key={c.id} className="py-2.5 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <Chip tone={c.status === "open" ? "warn" : "quiet"}>{c.status === "open" ? "Open" : "Solved"}</Chip>
                      <span className="text-text-muted dark:text-zinc-400">{dayText(c.createdAt)}</span>
                      {c.poId && (
                        <Link href={`/buying/orders/${c.poId}`} className={LINK}>
                          {c.poNumber}
                        </Link>
                      )}
                    </div>
                    <p className="mt-1 break-words">{c.text}</p>
                    {c.result && <p className="text-text-muted dark:text-zinc-400">Result: {c.result}</p>}
                    <div className="mt-1.5 flex gap-2">
                      {c.hasPhoto && (
                        <Button size="sm" className="max-md:min-h-11" onClick={() => setOpen({ photo: c.id })}>
                          Photo
                        </Button>
                      )}
                      {c.status === "open" && (
                        <Button
                          size="sm"
                          className="max-md:min-h-11"
                          onClick={async () => {
                            const reason = await promptDialog({ title: "Mark as solved", message: "How was it solved?", confirmLabel: "Solved" });
                            if (!reason?.trim()) return;
                            if (await act(() => buying.solve(c.id, reason.trim()), "Complaint solved")) {
                              reloadComplaints();
                              reloadScore();
                            }
                          }}
                        >
                          Mark as solved
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Usual terms">
            <dl className="grid grid-cols-2 gap-4">
              <Fact label="Currency">{s.currency ?? <NotSet />}</Fact>
              <Fact label="Delivery">{s.leadTimeDays === null ? <NotSet /> : plural(s.leadTimeDays, "day")}</Fact>
              <Fact label="Smallest order">{s.minimumOrderAmount && s.currency ? <Money amount={s.minimumOrderAmount} currency={s.currency} /> : <NotSet />}</Fact>
              <Fact label="Terms in words">{s.paymentTerms ?? <NotSet />}</Fact>
              {s.notes && (
                <div className="col-span-2">
                  <Fact label="Notes">{s.notes}</Fact>
                </div>
              )}
            </dl>
          </Section>
        </div>
      </div>

      {open === "edit" && <SupplierFormModal supplier={s} onClose={() => setOpen(null)} onSaved={reload} />}
      {open === "details" && <DetailsModal supplierId={id} name={s.name} detail={d} bank={manages} onClose={() => setOpen(null)} onDone={reloadMore} />}
      {open === "note" && <NoteModal about={s.name} supplierId={id} onClose={() => setOpen(null)} onDone={reloadMore} />}
      {open === "import" && <ImportPricesModal supplierId={id} onClose={() => setOpen(null)} onDone={reloadMore} />}
      {open === "complaint" && (
        <ComplaintModal
          supplierId={id}
          onClose={() => setOpen(null)}
          onDone={() => {
            reloadComplaints();
            reloadScore();
          }}
        />
      )}
      {open && typeof open === "object" && "price" in open && <PriceModal supplierId={id} currency={s.currency} price={open.price} items={byId} onClose={() => setOpen(null)} onDone={reloadMore} />}
      {open && typeof open === "object" && "add" in open && <PriceModal supplierId={id} currency={s.currency} start={open.add} items={byId} onClose={() => setOpen(null)} onDone={reloadMore} />}
      {open && typeof open === "object" && "contact" in open && <SupplierContactFormModal supplierId={id} contact={open.contact} onClose={() => setOpen(null)} onSaved={reload} />}
      {open && typeof open === "object" && "photo" in open && (
        <Modal onClose={() => setOpen(null)} size="md" title="Photo of the complaint">
          <PrivatePhoto path={paperUrl.complaint(open.photo)} alt="Photo of the complaint" className="mx-auto max-h-[70vh] rounded-xl" />
        </Modal>
      )}
    </Frame>
  );
}

// Counts from the last twelve months, never a made-up mark.
function Score({ score }: { score: SupplierScore }) {
  const facts: [string, string, boolean][] = [
    ["On time", score.delivery.due ? `${score.delivery.onTime} of ${score.delivery.due}` : "No dates yet", score.delivery.due > 0 && score.delivery.onTime < score.delivery.due],
    ["Came short", score.short.finished ? `${score.short.short} of ${score.short.finished}` : "Nothing finished yet", score.short.short > 0],
    ["Prices", score.prices.up || score.prices.down ? [score.prices.up && `${score.prices.up} up`, score.prices.down && `${score.prices.down} down`].filter(Boolean).join(", ") : "No changes", score.prices.up > 0],
    ["Complaints", score.complaints.total ? `${score.complaints.total}${score.complaints.open ? `, ${score.complaints.open} open` : ""}` : "None", score.complaints.open > 0],
  ];
  return (
    <Section title="How they did in the last 12 months">
      {score.orders === 0 ? (
        <p className={smallText}>Nothing ordered yet. After a few orders you see here if they are on time, deliver everything and keep their prices.</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {facts.map(([k, v, odd]) => (
              <div key={k}>
                <dt className="text-[13px] font-medium text-text-secondary dark:text-zinc-400">{k}</dt>
                <dd className={`mt-0.5 text-lg font-bold tabular-nums ${odd ? "text-warning-text dark:text-amber-300" : "text-text-primary dark:text-zinc-50"}`}>{v}</dd>
              </div>
            ))}
          </dl>
          {score.prices.changes.length > 0 && (
            <ul className={`mt-4 space-y-1 border-t border-border-light pt-3 dark:border-white/10 ${smallText}`}>
              {score.prices.changes.map((c, i) => (
                <li key={i}>
                  {c.name}: <Rate amount={c.from} currency={c.currency} />, now <Rate amount={c.to} currency={c.currency} />
                  {c.percent !== null && ` (${c.percent > 0 ? "+" : ""}${c.percent}%)`}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Section>
  );
}

function Prices({ prices, manages, onEdit, onRemove }: { prices: SupplierPrice[]; manages: boolean; onEdit: (p: SupplierPrice) => void; onRemove: (p: SupplierPrice) => void }) {
  const unit = (p: SupplierPrice) => (p.unitName ? unitText(p.unitName, p.unitFactor, p.stockUnit) : p.stockUnit);
  const valid = (p: SupplierPrice) => (p.validFrom && p.validTo ? `${dayText(p.validFrom)} to ${dayText(p.validTo)}` : p.validFrom ? `From ${dayText(p.validFrom)}` : p.validTo ? `Until ${dayText(p.validTo)}` : "Always");
  const amount = (p: SupplierPrice) => (
    <>
      <Rate amount={p.price} currency={p.currency} />
      {Number(p.discountPercent) > 0 && <span className="font-normal text-text-muted dark:text-zinc-400"> less {Number(p.discountPercent)}%</span>}
    </>
  );
  const buttons = (p: SupplierPrice) => (
    <div className="flex justify-end">
      <button type="button" onClick={() => onEdit(p)} aria-label={`Change the price of ${p.itemName}`} className={ICON}>
        <Pencil className="size-4" />
      </button>
      <button type="button" onClick={() => onRemove(p)} aria-label={`Remove the price of ${p.itemName}`} className={ICON}>
        <Trash2 className="size-4" />
      </button>
    </div>
  );
  return (
    <>
      <ul className="divide-y divide-border-light md:hidden dark:divide-white/10">
        {prices.map((p) => (
          <li key={p.id} className="flex items-start justify-between gap-2 py-3 text-sm">
            <div className="min-w-0">
              <p className="text-[15px] font-semibold text-text-primary dark:text-zinc-100">{p.itemName}</p>
              <p className="font-bold">
                {amount(p)} <span className="font-normal text-text-muted dark:text-zinc-400">for one {unit(p)}</span>
              </p>
              <p className="text-text-muted dark:text-zinc-400">
                {p.minQuantity > 1 ? `From ${countText(p.minQuantity)}. ` : ""}
                {p.leadTimeDays !== null ? `${plural(p.leadTimeDays, "day")}. ` : ""}
                {p.validFrom || p.validTo ? `${valid(p)}. ` : ""}
                {p.supplierSku ? `Code ${p.supplierSku}.` : ""}
              </p>
            </div>
            {manages && buttons(p)}
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm [&_td.text-end]:whitespace-nowrap">
          <thead>
            <tr className="text-[13px] text-text-secondary dark:text-zinc-400 [&>th]:pb-2 [&>th]:pe-3 [&>th]:font-medium">
              <th className="text-start">Item</th>
              <th className="text-start">Sold by</th>
              <th className="text-end">From</th>
              <th className="text-end">Price</th>
              <th className="text-end">Delivery</th>
              <th className="text-start">Valid</th>
              <th className="text-start">Their code</th>
              {manages && <th></th>}
            </tr>
          </thead>
          <tbody>
            {prices.map((p, i) => (
              <tr key={p.id} className="border-t border-border-light dark:border-white/10 [&>td]:py-2 [&>td]:pe-3">
                <td className="font-semibold text-text-primary dark:text-zinc-100">{prices[i - 1]?.ingredientId === p.ingredientId ? <span className="sr-only">{p.itemName}</span> : p.itemName}</td>
                <td>{unit(p)}</td>
                <td className="text-end tabular-nums">{countText(p.minQuantity)}</td>
                <td className="text-end font-semibold tabular-nums">{amount(p)}</td>
                <td className="text-end">{p.leadTimeDays === null ? <NotSet /> : plural(p.leadTimeDays, "day")}</td>
                <td>{valid(p)}</td>
                <td>{p.supplierSku ?? <NotSet />}</td>
                {manages && <td className="!pe-0">{buttons(p)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
