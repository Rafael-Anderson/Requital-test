"use client";

import { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { getShop, storefrontUrlFor } from "@/lib/api";

// The shop's sitemap address, for Google Search Console. Every storefront
// serves /sitemap.xml (and /robots.txt pointing at it) on its canonical host:
// the verified custom domain, else the subdomain, the same rule the pages'
// canonical tags and storefrontUrlFor use. Nothing to configure.
export function sitemapUrlFor(shop: Parameters<typeof storefrontUrlFor>[0]): string {
  return `${storefrontUrlFor(shop)}/sitemap.xml`;
}

export default function SitemapCard() {
  const toast = useToast();
  const [url, setUrl] = useState<string | null>(null);
  const [published, setPublished] = useState(true);

  useEffect(() => {
    let live = true;
    getShop()
      .then((shop) => {
        if (!live) return;
        setUrl(sitemapUrlFor(shop));
        setPublished(Boolean(shop.published));
      })
      .catch(() => {
        if (live) setUrl(null);
      });
    return () => {
      live = false;
    };
  }, []);

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast("Sitemap URL copied");
    } catch {
      toast("Could not copy URL", "error");
    }
  }

  return (
    <Card className="space-y-3">
      <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50">Sitemap</h3>
      <p className="text-xs text-text-faint">
        Your store has a sitemap that lists every product, collection and policy page shoppers can see, and keeps
        itself up to date. Hidden and unavailable products are left out. Your robots.txt already points search engines
        to it.
      </p>
      {url ? (
        <div className="flex items-center gap-2">
          <code
            title={url}
            data-testid="sitemap-url"
            className="min-w-0 flex-1 truncate rounded border border-border bg-surface px-2 py-1.5 text-xs dark:border-white/10 dark:bg-zinc-900"
          >
            {url}
          </code>
          <Button type="button" variant="secondary" size="sm" className="shrink-0" onClick={copy} aria-label="Copy sitemap URL">
            <Copy className="size-3.5" />
            Copy
          </Button>
        </div>
      ) : (
        <div className="h-8 animate-pulse rounded bg-surface dark:bg-zinc-900" aria-hidden="true" />
      )}
      {!published && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Your store is not published yet. The sitemap goes live when you publish it.
        </p>
      )}
      <div className="text-xs max-md:text-sm text-text-secondary dark:text-zinc-300">
        <p className="font-semibold">Submit this to Google Search Console</p>
        <ol className="mt-1 list-decimal space-y-1 ps-5">
          <li>Open Google Search Console (search.google.com/search-console) and sign in.</li>
          <li>Add your store address as a property and verify that you own it.</li>
          <li>Open Sitemaps in the menu, paste the sitemap URL above and press Submit.</li>
          <li>Come back after a few days: Google shows how many pages it found and indexed.</li>
        </ol>
      </div>
    </Card>
  );
}
