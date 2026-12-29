"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getMyCompanies } from "@/lib/api";
import { useShop } from "@/lib/shop-context";
import { useT } from "@/lib/i18n";

// The account page's way to the company somebody buys for. Nothing is drawn for a shopper
// without one, and nothing is asked in a shop that does not sell to companies.
export default function MyCompanies() {
  const t = useT();
  const { shop, shopSlug, shopBasePath } = useShop();
  const [companies, setCompanies] = useState<{ id: number; name: string }[]>([]);
  const on = shop?.companySales === true;
  useEffect(() => {
    if (!on) return;
    let live = true;
    getMyCompanies(shopSlug).then(
      (list) => live && setCompanies(list),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [on, shopSlug]);
  return companies.map((c) => (
    <Link key={c.id} href={`${shopBasePath}/account/companies/${c.id}`} className="rounded-lg border border-black/10 p-4 transition-colors hover:border-accent/50">
      <p className="font-medium"><bdi>{c.name}</bdi></p>
      <p className="text-sm text-zinc-500">{t("Quotes, orders and invoices of your company")}</p>
    </Link>
  ));
}
