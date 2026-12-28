"use client";

import { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import Toggle from "@/components/ui/Toggle";
import { useToast } from "@/components/ui/Toast";
import { getShop, storefrontUrlFor, updateSeo } from "@/lib/api";

// The addresses of the shop's sitemap and robots.txt, what each does, and whether AI
// services may read the shop. Every storefront serves both on its canonical host: the
// verified custom domain, else the subdomain, the same rule the pages' canonical tags
// and storefrontUrlFor use.
export default function SitemapCard({ aiReadersBlocked }: { aiReadersBlocked: boolean }) {
  const toast = useToast();
  const [origin, setOrigin] = useState<string | null>(null);
  const [published, setPublished] = useState(true);
  const [aiAllowed, setAiAllowed] = useState(!aiReadersBlocked);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    getShop()
      .then((shop) => {
        if (!live) return;
        setOrigin(storefrontUrlFor(shop));
        setPublished(Boolean(shop.published));
      })
      .catch(() => {
        if (live) setOrigin(null);
      });
    return () => {
      live = false;
    };
  }, []);

  async function changeAi(allowed: boolean) {
    setAiAllowed(allowed);
    setSaving(true);
    try {
      await updateSeo({ aiReadersBlocked: !allowed });
      toast(allowed ? "AI services may read your shop" : "AI services are asked to stay out");
    } catch (err) {
      setAiAllowed(!allowed);
      toast(err instanceof Error ? err.message : "Failed to save", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-4">
      <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50">Search engines and AI</h3>
      <AddressRow
        name="Sitemap"
        testId="sitemap-url"
        url={origin && `${origin}/sitemap.xml`}
        text="The list of every product, collection and policy page shoppers can see, so Google finds them all. It keeps itself up to date."
      />
      <AddressRow
        name="robots.txt"
        testId="robots-url"
        url={origin && `${origin}/robots.txt`}
        text="Tells search engines which pages to read. Your products, collections and policies are open; private pages such as the cart, checkout and customer accounts are closed."
      />
      {!published && (
        <p className="text-xs max-md:text-sm text-amber-700 dark:text-amber-400">
          Your store is not published yet, so it is closed to search engines. Both open when you publish it.
        </p>
      )}
      <div className="flex items-start justify-between gap-4 border-t border-border pt-4 dark:border-white/10">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-text-primary dark:text-zinc-50">AI services may read my shop</p>
          <p id="ai-readers-help" className="mt-0.5 text-xs max-md:text-sm text-text-secondary dark:text-zinc-300">
            Services such as ChatGPT, Claude and Perplexity can read your pages and may name your shop in an answer.
            Off asks them to stay out. Well known services follow it, but nobody can force it. Google Search is not affected.
          </p>
        </div>
        <Toggle
          checked={aiAllowed}
          onChange={changeAi}
          disabled={saving}
          label="AI services may read my shop"
          describedBy="ai-readers-help"
        />
      </div>
      <div className="border-t border-border pt-4 text-xs max-md:text-sm text-text-secondary dark:border-white/10 dark:text-zinc-300">
        <p className="font-semibold">Submit your sitemap to Google Search Console</p>
        <ol className="mt-1 list-decimal space-y-1 ps-5">
          <li>Open Google Search Console (search.google.com/search-console) and sign in.</li>
          <li>Add your store address as a property and verify that you own it.</li>
          <li>Open Sitemaps in the menu, paste the sitemap address above and press Submit.</li>
          <li>Come back after a few days: Google shows how many pages it found and indexed.</li>
        </ol>
      </div>
    </Card>
  );
}

function AddressRow({ name, text, url, testId }: { name: string; text: string; url: string | null; testId: string }) {
  const toast = useToast();
  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast(`${name} address copied`);
    } catch {
      toast("Could not copy the address", "error");
    }
  }
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-semibold text-text-primary dark:text-zinc-50">{name}</p>
      <p className="text-xs max-md:text-sm text-text-secondary dark:text-zinc-300">{text}</p>
      {url ? (
        <div className="flex items-center gap-2">
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            title={url}
            data-testid={testId}
            className="min-w-0 flex-1 truncate rounded border border-border bg-surface px-2 py-1.5 font-mono text-xs text-accent hover:underline max-md:flex max-md:min-h-11 max-md:items-center dark:border-white/10 dark:bg-zinc-900"
          >
            <span className="truncate">{url}</span>
          </a>
          <Button type="button" variant="secondary" size="sm" className="shrink-0" onClick={copy} aria-label={`Copy ${name} address`}>
            <Copy className="size-3.5" />
            Copy
          </Button>
        </div>
      ) : (
        <div className="h-8 animate-pulse rounded bg-surface dark:bg-zinc-900" aria-hidden="true" />
      )}
    </div>
  );
}
