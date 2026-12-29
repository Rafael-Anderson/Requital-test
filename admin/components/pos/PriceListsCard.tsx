"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Checkbox from "@/components/ui/Checkbox";
import Combobox from "@/components/ui/Combobox";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { getShopBasics, listProductsPage, pos } from "@/lib/api";
import { confirmDialog } from "@/lib/dialogs";
import type { PosPerson, PosPriceListFull } from "@/lib/pos-types";
import type { Product } from "@/lib/types";

// "12" a product with all its options, "12:34" one option of it.
interface Row {
  what: string;
  price: string;
}
interface Shop {
  products: { id: number; name: string; price: string | null; variants: { id: number; label: string; price: string | null }[] }[];
  currency: string;
}

const people = (n: number) => n ? `${n} ${n === 1 ? "customer" : "customers"}` : null;
const says = (l: PosPriceListFull) => [l.percentOff > 0 ? `${l.percentOff}% off` : null, l.prices.length ? `${l.prices.length} special ${l.prices.length === 1 ? "price" : "prices"}` : null, people(l.customers.length)].filter(Boolean).join(", ");

const tillProducts = async (): Promise<Shop> => {
  const { outlets, currency } = await pos.start();
  return { currency, products: outlets.length ? (await pos.catalogue(outlets[0].id)).products : [] };
};
// The same choice for a shop that has no till.
const shopProducts = async (): Promise<Shop> => {
  const { currency } = await getShopBasics();
  const all: Product[] = [];
  for (let page = 1, more = true; more && page <= 50; page++) {
    const { data, total } = await listProductsPage({ page, pageSize: 100 });
    all.push(...data);
    more = data.length > 0 && all.length < total;
  }
  const products = all
    .filter((p) => !p.isGiftCard)
    .map((p) => ({ id: p.id, name: p.name, price: p.hasVariants ? null : p.price, variants: p.hasVariants ? p.variants.map((v) => ({ id: v.id, label: v.label ?? p.name, price: v.price ?? p.price })) : [] }));
  return { currency, products };
};

/** Special prices such as VIP: the same lists for the till, for quotes and for company orders. */
export default function PriceListsCard({ company = false }: { company?: boolean }) {
  const [list, setList] = useState<PosPriceListFull[] | null>(null);
  const [shop, setShop] = useState<Shop>({ products: [], currency: "AED" });
  const [failed, setFailed] = useState(false);
  const [edit, setEdit] = useState<PosPriceListFull | "new" | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([pos.priceLists(), company ? shopProducts() : tillProducts()])
      .then(([l, s]) => {
        if (!live) return;
        setList(l);
        setShop(s);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [company]);
  return (
    <Card>
      <h3 className="mb-2 text-[15px] font-bold text-text-primary dark:text-zinc-50">Special price lists</h3>
      <p className="text-sm text-text-muted">
        {company
          ? "Other prices for a company, for example a hotel. Choose the list on the page of the company, and its quotes and orders start with these prices. The till uses the same lists. Your website keeps the normal prices."
          : "Other prices at the till, for example VIP or staff. A customer on a list gets its prices as soon as they are on the bill. Your website keeps the normal prices."}
      </p>
      {failed && <p className="mt-3 text-sm text-text-muted">The price lists could not be loaded. Open this page again to retry.</p>}
      {!list && !failed && <div className="mt-3 h-14 animate-pulse rounded-lg bg-border-light motion-reduce:animate-none dark:bg-white/5" role="status" aria-label="Loading the price lists" />}
      {list && (
        <>
          <ul className="mt-2 divide-y divide-border-light dark:divide-white/5">
            {list.map((l) => (
              <li key={l.id} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-text-primary max-md:text-base dark:text-zinc-100">{l.name}</span>
                  <span className="block text-xs text-text-muted max-md:text-sm">{says(l)}</span>
                </span>
                <Button aria-label={`Change ${l.name}`} onClick={() => setEdit(l)}>
                  Change
                </Button>
              </li>
            ))}
          </ul>
          <Button onClick={() => setEdit("new")} className="mt-2">
            Add a price list
          </Button>
        </>
      )}
      {edit && (
        <PriceListModal
          list={edit === "new" ? null : edit}
          others={list?.filter((l) => l !== edit) ?? []}
          shop={shop}
          company={company}
          onClose={() => setEdit(null)}
          onSaved={(next) => {
            setList(next);
            setEdit(null);
          }}
        />
      )}
    </Card>
  );
}

const number = (s: string) => (s.trim() === "" ? NaN : Number(s));

function PriceListModal({ list, others, shop, company, onClose, onSaved }: { list: PosPriceListFull | null; others: PosPriceListFull[]; shop: Shop; company: boolean; onClose: () => void; onSaved: (list: PosPriceListFull[]) => void }) {
  const toast = useToast();
  const [name, setName] = useState(list?.name ?? "");
  const [percent, setPercent] = useState(String(list?.percentOff ?? 10));
  const [cashiers, setCashiers] = useState(list?.cashierMayChoose ?? false);
  const [rows, setRows] = useState<Row[]>(list?.prices.map((p) => ({ what: [p.productId, p.variantId].filter(Boolean).join(":"), price: String(p.price) })) ?? []);
  const [customers, setCustomers] = useState<PosPerson[]>(list?.customers ?? []);
  const [busy, setBusy] = useState(false);

  // What each choice costs everybody, to compare with.
  const known = useMemo(
    () =>
      new Map(
        shop.products.flatMap((p) =>
          p.variants.length
            ? [[String(p.id), { label: `${p.name}, every option`, price: null as string | null }] as const, ...p.variants.map((v) => [`${p.id}:${v.id}`, { label: `${p.name}, ${v.label}`, price: v.price }] as const)]
            : [[String(p.id), { label: p.name, price: p.price }] as const],
        ),
      ),
    [shop.products],
  );
  const options = useMemo(() => {
    const all = [...known].map(([value, { label }]) => ({ value, label }));
    const gone = (list?.prices ?? []).map((p) => [p.productId, p.variantId].filter(Boolean).join(":")).filter((v) => !known.has(v));
    return [...all, ...gone.map((value) => ({ value, label: "A product that is not on sale now" }))];
  }, [known, list]);

  const off = number(percent);
  const wrong = !name.trim()
    ? "Give the list a name"
    : !(off >= 0 && off <= 100)
      ? "Enter a percent from 0 to 100"
      : rows.some((r) => !r.what || !(number(r.price) >= 0))
        ? "Fill in every special price"
        : new Set(rows.map((r) => r.what)).size !== rows.length
          ? "A product is there twice"
          : !off && !rows.length
            ? "Enter a percent, or a special price"
            : null;
  const set = (i: number, next: Partial<Row>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...next } : r)));

  async function save() {
    setBusy(true);
    try {
      onSaved(
        await pos.savePriceList(
          {
            name: name.trim(),
            percentOff: off,
            cashierMayChoose: cashiers,
            prices: rows.map((r) => {
              const [productId, variantId] = r.what.split(":").map(Number);
              return { productId, ...(variantId && { variantId }), price: Number(r.price) };
            }),
            customerIds: customers.map((c) => c.id),
          },
          list?.id,
        ),
      );
      toast("Saved");
    } catch (err) {
      toast((err as Error).message, "error");
      setBusy(false);
    }
  }
  async function remove() {
    if (!(await confirmDialog({ title: `Remove "${list!.name}"?`, message: "Open bills on this list go back to the normal prices. Finished sales stay as they are.", confirmLabel: "Remove", destructive: true }))) return;
    setBusy(true);
    try {
      onSaved(await pos.removePriceList(list!.id));
    } catch (err) {
      toast((err as Error).message, "error");
      setBusy(false);
    }
  }

  return (
    <Modal title={list ? "Change this price list" : "New price list"} size="md" onClose={onClose}>
      {(requestClose) => (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="space-y-5">
            <Input label="Name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder={company ? "For example: Hotels" : "For example: VIP"} />
            <div>
              <Input label="Percent off the normal price" inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} className="max-w-xs" />
              <p className="mt-1.5 text-xs text-text-muted max-md:text-sm">For every product without a special price below. 0 means none. Nobody pays more with a list than without it, and it does not add to a sale: the lower price counts.</p>
            </div>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Special prices</legend>
              <ul className="space-y-3">
                {rows.map((r, i) => (
                  <li key={i} className="flex items-end gap-2 rounded-xl border border-border p-3 dark:border-white/10">
                    <div className="min-w-0 flex-1 space-y-2">
                      <Combobox ariaLabel={`Product ${i + 1}`} value={r.what} onChange={(what) => set(i, { what })} options={options} placeholder="Choose a product" />
                      <Input label={`Price in ${shop.currency}`} inputMode="decimal" value={r.price} onChange={(e) => set(i, { price: e.target.value })} />
                      {known.get(r.what)?.price && (
                        <p className="text-xs text-text-muted max-md:text-sm">
                          Everybody pays <Money amount={known.get(r.what)!.price!} currency={shop.currency} />
                        </p>
                      )}
                    </div>
                    <button type="button" aria-label={`Remove special price ${i + 1}`} onClick={() => setRows(rows.filter((_, k) => k !== i))} className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-border-light dark:hover:bg-white/10">
                      <Trash2 className="size-5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              <Button type="button" className={rows.length ? "mt-3" : ""} disabled={rows.length >= 2000} onClick={() => setRows([...rows, { what: "", price: "" }])}>
                <Plus className="-mt-0.5 me-1 inline size-4" aria-hidden="true" />
                Add a special price
              </Button>
            </fieldset>
            {/* Who gets it at the till is a matter of the till. A company has its own choice. */}
            {!company && (
              <>
                <Customers list={customers} others={others} onChange={setCustomers} />
                <div>
                  <Checkbox label="Cashiers may choose this list by hand" checked={cashiers} onChange={(e) => setCashiers(e.target.checked)} />
                  <p className="mt-1.5 text-xs text-text-muted max-md:text-sm">Managers always may. Every choice is in the activity log.</p>
                </div>
              </>
            )}
          </div>
          <div className="sticky -bottom-6 -mb-6 mt-5 flex flex-wrap items-center gap-2 border-t border-border bg-white py-4 dark:border-white/10 dark:bg-zinc-900">
            {list && (
              <Button type="button" variant="danger" disabled={busy} onClick={() => void remove()}>
                Remove
              </Button>
            )}
            <span className="ms-auto text-sm text-text-muted" role="status">
              {wrong}
            </span>
            <Button type="button" onClick={requestClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !!wrong}>
              Save
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function Customers({ list, others, onChange }: { list: PosPerson[]; others: PosPriceListFull[]; onChange: (next: PosPerson[]) => void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ q: string; list: PosPerson[]; failed?: boolean }>({ q: "", list: [] });
  const q = query.trim();
  useEffect(() => {
    if (q.length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      pos
        .customers(q)
        .then((r) => live && setFound({ q, list: r }))
        .catch(() => live && setFound({ q, list: [], failed: true }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  const answered = q.length >= 2 && found.q === q;
  const free = answered ? found.list.filter((c) => !list.some((x) => x.id === c.id)) : [];
  const onOther = (id: number) => others.find((l) => l.customers.some((c) => c.id === id))?.name;
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">Customers who always get these prices</legend>
      <Input label="Find a customer" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or phone" />
      {free.length > 0 && (
        <ul className="mt-2 divide-y divide-border-light rounded-xl border border-border dark:divide-white/5 dark:border-white/10" aria-label="Found">
          {free.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => {
                  onChange([...list, c]);
                  setQuery("");
                }}
                className="flex min-h-[52px] w-full cursor-pointer items-center gap-3 px-3 py-2 text-start hover:bg-border-light dark:hover:bg-white/5"
              >
                <Plus className="size-4 shrink-0 text-accent-text dark:text-brand-mint" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium max-md:text-base">{c.name}</span>
                  <span className="block text-xs text-text-muted max-md:text-sm">
                    {c.phone}
                    {onOther(c.id) && `. Now on ${onOther(c.id)}, moves to this list`}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {answered && !free.length && <p className="mt-2 text-sm text-text-muted">{found.failed ? "The search did not answer. Try again in a moment." : found.list.length ? "Already on this list." : "Nobody found. A new customer can be added at the till."}</p>}
      {list.length > 0 && (
        <ul className="mt-2 divide-y divide-border-light dark:divide-white/5" aria-label="On this list">
          {list.map((c) => (
            <li key={c.id} className="flex items-center gap-3 py-1">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium max-md:text-base">{c.name}</span>
                <span className="block text-xs text-text-muted max-md:text-sm">{c.phone}</span>
              </span>
              <button type="button" aria-label={`Take ${c.name} off this list`} onClick={() => onChange(list.filter((x) => x.id !== c.id))} className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-border-light dark:hover:bg-white/10">
                <Trash2 className="size-5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
