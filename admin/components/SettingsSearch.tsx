"use client";

import { usePhone } from "@/lib/usePhone";
import { useState } from "react";
import Link from "next/link";
import { ArrowRightLeft, BadgeCheck, BadgePercent, Bell, Boxes, Briefcase, ChartLine, CreditCard, FileText, Gift, Globe, LayoutGrid, Link2, ListPlus, Mail, MapPin, MessageCircle, Motorbike, Package, Palette, Percent, Plug, ReceiptText, Search, Share2, Shield, ShoppingBag, Calculator, SlidersHorizontal, Star, Stethoscope, Store, Truck, Users, type LucideIcon } from "lucide-react";
import Card from "@/components/ui/Card";
import MenuCard from "@/components/phone/MenuCard";
import { searchSettings, settingsGroupsFor } from "@/lib/settings-registry";
import { useAuth } from "@/lib/auth-context";
import { useGettingReady } from "@/lib/useGettingReady";
import { useRidersOn } from "@/lib/useRiders";
import { useTillOn } from "@/lib/useTill";
import { canOpen } from "@/lib/access";

const GROUP_ICONS: Record<string, LucideIcon> = {
  business: Briefcase,
  selling: BadgePercent,
  fulfilment: Truck,
  outlets: MapPin,
  storefront: Globe,
  team: Users,
  notifications: Bell,
  integrations: Plug,
  diagnostics: Stethoscope,
};

// The phone list shows one icon per page, so the rows can be told apart at a glance.
const PAGE_ICONS: Record<string, LucideIcon> = {
  "/settings/business/information": Store,
  "/settings/business/domain": Globe,
  "/settings/business/sending-domain": Mail,
  "/settings/business/store-configuration": SlidersHorizontal,
  "/settings/business/custom-fields": ListPlus,
  "/settings/business/plan-billing": BadgeCheck,
  "/settings/selling/money-tax": ReceiptText,
  "/settings/business/tax-classes": Percent,
  "/settings/selling/products-stock": Boxes,
  "/settings/selling/loyalty": Star,
  "/settings/selling/gifts": Gift,
  "/settings/selling/point-of-sale": Calculator,
  "/integrations/payments": CreditCard,
  "/settings/fulfilment/pickup": Package,
  "/settings/fulfilment/riders": Motorbike,
  "/integrations": Plug,
  "/theme": Palette,
  "/settings/storefront/display": LayoutGrid,
  "/settings/business/online-presence": Share2,
  "/settings/business/seo": Search,
  "/settings/business/policy-pages": FileText,
  "/settings/storefront/redirects": ArrowRightLeft,
  "/settings/security": Shield,
  "/integrations/messaging": MessageCircle,
  "/integrations/analytics": ChartLine,
  "/integrations/sales-channels": ShoppingBag,
  "/integrations/google-merchant": Link2,
};

// The Settings landing page: a search box over every individual setting, and
// below it the groups as cards (what the sidebar shows, with descriptions).
export default function SettingsSearch() {
  const [query, setQuery] = useState("");
  const phone = usePhone();
  const { user } = useAuth();
  const ridersOn = useRidersOn();
  const tillOn = useTillOn();
  const [all, setAll] = useState(false);
  const gettingReady = useGettingReady();
  const short = !!gettingReady && !all;
  const groups = settingsGroupsFor(user, ridersOn, short, tillOn);
  const hits = searchSettings(query).filter((hit) => canOpen(user, hit.href) && (ridersOn || hit.href !== "/settings/fulfilment/riders") && (tillOn || hit.href !== "/settings/selling/point-of-sale"));
  const searching = query.trim().length > 0;

  return (
    <div className="space-y-6 max-md:space-y-3.5">
      <div className="relative max-w-xl">
        <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-4 text-text-faint max-md:start-4 max-md:size-5 max-md:text-text-muted" aria-hidden="true" />
        <input
          type="search"
          aria-label="Search settings"
          placeholder={phone ? "Search settings" : "Search settings, e.g. VAT, delivery hours, logo"}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="flex h-10 w-full rounded-[10px] max-md:h-[50px] max-md:rounded-[18px] max-md:ps-12 max-md:shadow-none border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 ps-9 pe-3 text-sm shadow-sm shadow-black/5 outline-none transition-shadow focus:border-accent focus:ring-[3px] focus:ring-accent/20"
        />
      </div>

      {/* A phone gets the same groups as tappable rows, the look of the More page. */}
      <div className="space-y-3.5 md:hidden">
        {!searching && groups.map((group) => <MenuCard key={group.id} label={group.label} rows={group.pages.map((page) => ({ ...page, icon: PAGE_ICONS[page.href] ?? GROUP_ICONS[group.id] }))} />)}
        {searching && hits.length > 0 && <MenuCard label="Settings found" rows={hits.map((hit) => ({ href: hit.href, label: hit.label, description: hit.location }))} />}
        {searching && hits.length === 0 && <p className="px-1 text-[15px] text-text-muted">No settings match &ldquo;{query.trim()}&rdquo;.</p>}
      </div>

      <div className="max-md:hidden">
      {searching ? (
        <Card>
          {hits.length === 0 ? (
            <p className="text-sm text-text-muted">No settings match &ldquo;{query.trim()}&rdquo;.</p>
          ) : (
            <ul className="divide-y divide-border dark:divide-white/10" aria-label="Search results">
              {hits.map((hit) => (
                <li key={`${hit.href}|${hit.label}`}>
                  <Link href={hit.href} className="flex items-baseline justify-between gap-4 py-2.5 hover:text-accent-text dark:hover:text-accent">
                    <span className="text-sm font-semibold">{hit.label}</span>
                    <span className="text-xs text-text-faint shrink-0">{hit.location}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          {groups.map((group) => (
            <Card key={group.id}>
              <h2 className="text-[15px] font-bold text-text-primary dark:text-zinc-50">{group.label}</h2>
              <p className="text-xs text-text-faint mb-3">{group.question}</p>
              <ul className="space-y-2">
                {group.pages.map((page) => (
                  <li key={page.href}>
                    <Link href={page.href} className="block group">
                      <span className="text-sm font-semibold text-accent-text dark:text-accent group-hover:underline">
                        {page.label}
                        {page.external ? " ↗" : ""}
                      </span>
                      <span className="block text-xs text-text-muted">{page.description}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
      </div>
      {short && !searching && (
        <button type="button" onClick={() => setAll(true)} className="min-h-11 cursor-pointer text-[15px] font-semibold text-accent-text underline decoration-transparent hover:decoration-current md:text-sm dark:text-accent">
          Show all settings
        </button>
      )}
    </div>
  );
}
