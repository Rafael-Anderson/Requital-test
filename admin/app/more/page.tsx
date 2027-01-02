"use client";

import { useEffect, useState } from "react";
import { ClipboardList, Package, Search, UserRound } from "lucide-react";
import PageShell from "@/components/ui/PageShell";
import PageTitle from "@/components/ui/PageTitle";
import MenuCard, { type MenuCardRow } from "@/components/phone/MenuCard";
import { CARD, SOFT } from "@/components/phone/look";
import { useAuth } from "@/lib/auth-context";
import { globalSearch } from "@/lib/api";
import { menuFor, searchMenu } from "@/lib/menu";
import { useBuyingOn } from "@/lib/useBuying";
import { useBooksOn } from "@/lib/useBooks";
import { useCompanyOn } from "@/lib/useCompany";
import { useTillOn } from "@/lib/useTill";

const SEARCH_DEBOUNCE_MS = 300;

// The last item of the phone's bottom bar. The search box finds pages and settings at once,
// and orders, products and customers as soon as the server answers.
export default function MorePage() {
  const { user } = useAuth();
  const tillOn = useTillOn();
  const buyingOn = useBuyingOn();
  const companyOn = useCompanyOn();
  const booksOn = useBooksOn();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ q: string; rows: MenuCardRow[] }>({ q: "", rows: [] });
  const q = query.trim();

  useEffect(() => {
    if (q.length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      globalSearch(q)
        .then((r) => {
          if (!live) return;
          setFound({
            q,
            rows: [
              ...r.orders.map((o) => ({ href: `/orders/${o.id}`, label: `Order #${o.shopOrderNumber}`, description: o.customerName, icon: ClipboardList })),
              ...r.products.map((p) => ({ href: `/products/${p.id}/edit`, label: p.name, description: p.sku, icon: Package })),
              ...r.customers.map((c) => ({ href: `/customers/${c.id}`, label: c.name, description: c.phone, icon: UserRound })),
            ],
          });
        })
        .catch(() => {});
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q]);

  const pages = searchMenu(q, user, tillOn, buyingOn, companyOn, booksOn).map((h) => ({ href: h.href, label: h.label, description: h.where || undefined }));
  const records = found.q === q ? found.rows : [];

  return (
    <PageShell>
      <div className="mx-auto max-w-2xl space-y-3.5">
        <PageTitle className="text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50">More</PageTitle>
        <div className={`${CARD} relative focus-within:border-accent`}>
          <Search className="pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2 text-text-muted" aria-hidden="true" />
          <input
            type="search"
            enterKeyHint="search"
            aria-label="Search pages, settings, orders, products and customers"
            placeholder="Search anything"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-[50px] w-full rounded-[18px] bg-transparent ps-12 pe-4 text-base outline-none placeholder:text-text-muted"
          />
        </div>
        {q ? (
          <>
            {records.length > 0 && <MenuCard label="Orders, products and customers" rows={records} />}
            {pages.length > 0 && <MenuCard label="Pages and settings" rows={pages} />}
            {!pages.length && !records.length && <p className={`px-1 text-[15px] ${SOFT}`}>Nothing matches &ldquo;{q}&rdquo;.</p>}
          </>
        ) : (
          menuFor(user, tillOn, buyingOn, companyOn, booksOn).map((rows) => <MenuCard key={rows[0].href} rows={rows} />)
        )}
      </div>
    </PageShell>
  );
}
