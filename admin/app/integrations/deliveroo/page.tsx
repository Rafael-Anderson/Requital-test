"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Copy, RefreshCw } from "lucide-react";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import PageShell from "@/components/ui/PageShell";
import LoadFailed from "@/components/ui/LoadFailed";
import ScrollFade from "@/components/ui/ScrollFade";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import DeliverooCoverCard from "@/components/deliveroo/DeliverooCoverCard";
import { useIntegrationReadiness } from "@/lib/useIntegrationReadiness";
import {
  createChannelConnection,
  deliverooWebhookUrl,
  getDeliverooOverview,
  getDeliverooSiteBrand,
  listOutlets,
  requestChannelVerification,
  setChannelConnectionEnabled,
  syncDeliverooConnection,
} from "@/lib/api";
import type { DeliverooOverview, DeliverooSite, DeliverooWebhookPaths, Outlet } from "@/lib/types";

type Ready = Extract<DeliverooOverview, { available: true }>;

// What each Developer Portal webhook field should point at.
export const WEBHOOK_ROWS: { key: keyof DeliverooWebhookPaths; label: string }[] = [
  { key: "orders", label: "Orders API: order events" },
  { key: "picking", label: "Picking API: order events" },
  { key: "riders", label: "Rider status events" },
  { key: "menu", label: "Menu events" },
  { key: "catalogue", label: "Catalogue API events" },
];

const UPLOAD_LABEL: Record<string, string> = {
  uploaded: "Sent, waiting for Deliveroo",
  success: "Accepted by Deliveroo",
  external_error: "Rejected by Deliveroo",
  internal_error: "Deliveroo had a problem, trying again later",
};

function when(iso: string | null | undefined) {
  return iso ? new Date(iso).toLocaleString() : "Never";
}

function envLabel(env: string | null) {
  if (env === "sandbox") return "Sandbox (test orders only)";
  if (env === "production") return "Live";
  return "Not live yet";
}

// Products by name, each with what is wrong and a way to open it.
function ProductNotes({ title, items, total, tone }: {
  title: string;
  items: { productId: number | null; name: string | null; text: string }[];
  total: number;
  tone: "error" | "notice";
}) {
  if (items.length === 0) return null;
  return (
    <div className="rounded-lg bg-gray-50 p-3 dark:bg-white/5 text-xs">
      <p className={`font-medium ${tone === "error" ? "text-red-700 dark:text-red-400" : "text-amber-700 dark:text-amber-400"}`}>{title}</p>
      <ul className="mt-1.5 max-h-60 space-y-1.5 overflow-y-auto">
        {items.map((p, i) => (
          <li key={`${p.productId}-${i}`}>
            {p.name &&
              (p.productId ? (
                <Link href={`/products/${p.productId}/edit`} className="font-medium underline underline-offset-2">{p.name}</Link>
              ) : (
                <span className="font-medium">{p.name}</span>
              ))}
            {p.name && ": "}
            <span className="text-text-secondary">{p.text}</span>
          </li>
        ))}
      </ul>
      {total > items.length && <p className="mt-1.5 text-text-faint">And {total - items.length} more.</p>}
    </div>
  );
}

function SiteRow({ site, onChanged }: { site: DeliverooSite; onChanged: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const c = site.catalogue;

  async function run(name: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(name);
    try {
      await fn();
      if (ok) toast(ok);
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : "That did not work", "error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="rounded-lg border border-gray-200 p-3 space-y-2 dark:border-white/10" data-testid={`deliveroo-site-${site.id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium">
          {site.outletName}{" "}
          <span className="text-xs text-text-faint">
            location <span className="font-mono" dir="ltr">{site.locationId ?? "not set"}</span>
            {site.brandId && (
              <>
                , brand <span className="font-mono" dir="ltr">{site.brandId}</span>
              </>
            )}
          </span>
        </p>
        <p className="text-xs">
          {!site.verified ? (
            <span className="text-amber-700 dark:text-amber-400">Waiting for Requital to verify the location</span>
          ) : site.enabled ? (
            <span className="text-green-700 dark:text-green-400">On</span>
          ) : (
            <span className="text-text-secondary">Off</span>
          )}
        </p>
      </div>
      {site.apiSuite !== "retail" && (
        <p className="text-xs text-text-secondary">This site uses the restaurant Order API. Catalogue sync is for Retail sites only.</p>
      )}
      {site.apiSuite === "retail" && (
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
          <dt className="text-text-faint">Catalogue</dt>
          <dd>
            {c?.lastUploadStatus ? (UPLOAD_LABEL[c.lastUploadStatus] ?? c.lastUploadStatus) : "Not sent yet"}
            {c?.itemCount != null && ` (${c.itemCount} items)`}
          </dd>
          <dt className="text-text-faint">Last sent</dt>
          <dd>{when(c?.lastUploadAt)}</dd>
          <dt className="text-text-faint">Availability last sent</dt>
          <dd>{when(c?.lastAvailabilityAt)}</dd>
          <dt className="text-text-faint">Orders last synced</dt>
          <dd>{when(site.lastSyncAt)}</dd>
        </dl>
      )}
      {(c?.lastError || site.lastError) && (
        <p className="text-xs text-red-700 dark:text-red-400" role="alert">
          {c?.lastError ?? site.lastError}
        </p>
      )}
      {c && (
        <>
          <ProductNotes
            title={c.lastError ? "What to fix" : "Accepted, with notes from Deliveroo"}
            tone={c.lastError ? "error" : "notice"}
            items={(c.problems ?? []).map((p) => ({ ...p, text: p.message }))}
            total={c.problems?.length ?? 0}
          />
          <ProductNotes
            title={`Left out of Deliveroo (${c.skipped?.total ?? 0})`}
            tone="notice"
            items={(c.skipped?.items ?? []).map((p) => ({ ...p, text: p.reason }))}
            total={c.skipped?.total ?? 0}
          />
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {site.apiSuite === "retail" && site.enabled && (
          <Button
            size="sm"
            loading={busy === "sync"}
            onClick={() =>
              run("sync", async () => {
                const r = await syncDeliverooConnection(site.id);
                if (r.message) throw new Error(r.message);
                const left = r.skipped ? ` ${r.skipped} left out, see why below.` : "";
                toast(
                  r.uploaded
                    ? `Catalogue sent to Deliveroo.${left}`
                    : r.pending
                      ? "Deliveroo is still checking the last catalogue. Try again when it has answered."
                      : r.availability
                        ? "Availability sent to Deliveroo"
                        : "Nothing changed since the last sync",
                );
              })
            }
          >
            <RefreshCw className="size-4 me-1.5 -mt-0.5 inline" aria-hidden="true" />
            Sync to Deliveroo now
          </Button>
        )}
        {site.verified && (
          <Button
            size="sm"
            variant="secondary"
            loading={busy === "enable"}
            onClick={() => run("enable", () => setChannelConnectionEnabled(site.id, !site.enabled), site.enabled ? "Turned off" : "Turned on")}
          >
            {site.enabled ? "Turn off" : "Turn on"}
          </Button>
        )}
        {!site.verified && (
          <Button
            size="sm"
            variant="secondary"
            loading={busy === "verify"}
            onClick={() => run("verify", () => requestChannelVerification(site.id), "Requital has been asked to verify this location")}
          >
            Ask Requital to verify
          </Button>
        )}
      </div>
    </li>
  );
}

// Integrations > Deliveroo (Retail Platform Suite). Requital decides whether a
// shop uses the sandbox or the live Deliveroo; the merchant maps an outlet to
// its Deliveroo location, then sends its catalogue.
export default function DeliverooIntegrationPage() {
  const toast = useToast();
  const readiness = useIntegrationReadiness("deliveroo");
  const [data, setData] = useState<DeliverooOverview | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [locationId, setLocationId] = useState("");
  const [brandId, setBrandId] = useState("");
  const [siteId, setSiteId] = useState("");
  const [saving, setSaving] = useState(false);
  const [fetchingBrand, setFetchingBrand] = useState(false);
  const [brandError, setBrandError] = useState<string | null>(null);
  const latest = useRef(0);
  const reload = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    const mine = ++latest.current;
    getDeliverooOverview()
      .then((d) => {
        if (mine !== latest.current) return;
        setLoadError(false);
        setData(d);
        if (d.available)
          listOutlets()
            .then((o) => {
              if (mine !== latest.current) return;
              setOutlets(o);
            })
            .catch(() => {});
      })
      .catch(() => {
        if (mine === latest.current) setLoadError(true);
      });
  }, [reloadKey]);

  if (loadError) return <PageShell><LoadFailed what="the Deliveroo settings" onRetry={reload} /></PageShell>;
  if (!data) return <PageShell><CardSkeleton /></PageShell>;

  if (!data.available) {
    return (
      <PageShell>
        <Card>
          <h2 className="text-[15px] font-bold">Deliveroo</h2>
          <p className="mt-2 text-sm text-text-secondary">
            Sell on Deliveroo and receive Deliveroo orders here.{" "}
            {readiness?.message ?? "Deliveroo isn't turned on for your shop. Contact Requital support."}
          </p>
        </Card>
      </PageShell>
    );
  }

  const ready: Ready = data;

  // Deliveroo's Get Site Brand ID for the location (or the site id, when it
  // differs). Returns null and shows why when Deliveroo has no answer.
  async function fetchBrandId(location: string, site: string): Promise<string | null> {
    const id = (site || location).trim();
    if (!id) {
      setBrandError("Enter the Deliveroo location id first.");
      return null;
    }
    setFetchingBrand(true);
    setBrandError(null);
    try {
      const r = await getDeliverooSiteBrand(id);
      setBrandId(r.brandId);
      return r.brandId;
    } catch (err) {
      setBrandError(err instanceof Error ? err.message : "Could not get the brand id from Deliveroo.");
      return null;
    } finally {
      setFetchingBrand(false);
    }
  }

  async function addSite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Read the fields from the form itself, so a value set by keyboard, autofill
    // or a script counts even if React never saw a change event for it.
    const form = new FormData(e.currentTarget);
    const field = (name: string, state: string) => String(form.get(name) ?? state).trim();
    const outlet = field("outletId", "");
    const location = field("locationId", locationId);
    const site = field("siteId", siteId);
    let brand = field("brandId", brandId);
    if (!outlet || !location) {
      toast("Choose an outlet and enter the Deliveroo location id", "error");
      return;
    }
    setSaving(true);
    try {
      if (!brand) {
        const found = await fetchBrandId(location, site);
        if (!found) return;
        brand = found;
      }
      await createChannelConnection({
        outletId: Number(outlet),
        provider: "deliveroo",
        apiSuite: "retail",
        externalLocationId: location,
        externalBrandId: brand,
        ...(site ? { externalSiteId: site } : {}),
      });
      toast("Location added. Requital will verify it before it can be turned on.");
      setLocationId("");
      setBrandId("");
      setSiteId("");
      setBrandError(null);
      reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not add the location", "error");
    } finally {
      setSaving(false);
    }
  }

  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).then(() => toast("Copied"));
  };

  return (
    <PageShell variant="wide">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <Card className="space-y-3">
          <h2 className="text-[15px] font-bold">Status</h2>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm max-md:gap-y-2.5 md:grid-cols-2">
            <dt className="text-text-faint">Deliveroo for this shop</dt>
            <dd data-testid="deliveroo-env">{envLabel(ready.environment)}</dd>
            {ready.platform && (
              <>
                <dt className="text-text-faint">Requital API access</dt>
                <dd>{ready.platform.hasCredentials ? "Set up" : "Not set up yet"}</dd>
                <dt className="text-text-faint">Webhook signing</dt>
                <dd>{ready.platform.hasWebhookSecret ? "Set up" : "Not set up yet"}</dd>
              </>
            )}
          </dl>
          {readiness && !readiness.ready && readiness.message && (
            <p className="text-sm text-text-secondary" data-testid="deliveroo-missing">
              {readiness.message} You can still add your locations below.
            </p>
          )}
          {readiness === null && !ready.environment && (
            <p className="text-sm text-text-secondary">
              Deliveroo isn&apos;t live for your shop yet. Contact Requital support. You can still add your locations below.
            </p>
          )}
          {ready.environment === "sandbox" && (
            <p className="text-xs text-text-faint">
              Sandbox orders are tests from Deliveroo&apos;s developer portal. They never reach a real customer.
            </p>
          )}
        </Card>

        {ready.webhookPaths && (
          <Card className="space-y-3">
            <div>
              <h2 className="text-[15px] font-bold">Webhook addresses</h2>
              <p className="mt-1 text-xs text-text-faint">
                Requital sets these in the Deliveroo Developer Portal. They are shown here for reference.
              </p>
            </div>
            <ul className="space-y-2">
              {WEBHOOK_ROWS.map((row) => {
                const url = deliverooWebhookUrl(ready.webhookPaths![row.key]);
                return (
                  <li key={row.key} className="text-sm">
                    <p className="text-xs text-text-faint">{row.label}</p>
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 truncate font-mono text-xs" dir="ltr" title={url}>{url}</span>
                      <button
                        type="button"
                        className="shrink-0 rounded p-1 text-text-secondary hover:bg-gray-100 dark:hover:bg-white/10"
                        aria-label={`Copy ${row.label} address`}
                        onClick={() => copy(url)}
                      >
                        <Copy className="size-4" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}

        {ready.cover && <DeliverooCoverCard cover={ready.cover} onChanged={reload} />}

        <Card className="space-y-4 lg:col-span-2">
          <div>
            <h2 className="text-[15px] font-bold">Locations</h2>
            <p className="mt-1 text-xs text-text-faint">
              Each Deliveroo location is fulfilled by one outlet. Its products, prices and stock are sent to Deliveroo, and its orders arrive there.
            </p>
          </div>
          {ready.connections.length === 0 ? (
            <p className="text-sm text-text-secondary">No Deliveroo locations yet.</p>
          ) : (
            <ul className="space-y-3">
              {ready.connections.map((s) => (
                <SiteRow key={s.id} site={s} onChanged={reload} />
              ))}
            </ul>
          )}
          <form onSubmit={addSite} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            {/* Uncontrolled on purpose: the form reads the chosen outlet from the
                element at submit, so a choice made by keyboard, autofill or a
                script is never reverted by a re-render. One outlet = preselected
                (the key remounts the select once the outlets arrive). */}
            <Select
              key={outlets.map((o) => o.id).join(",")}
              label="Outlet"
              name="outletId"
              defaultValue={outlets.length === 1 ? String(outlets[0].id) : ""}
            >
              <option value="">Choose an outlet</option>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </Select>
            <Input label="Deliveroo location id" name="locationId" value={locationId} onChange={(e) => setLocationId(e.target.value)} dir="ltr" />
            <div>
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <Input
                    label="Deliveroo brand id (optional)"
                    name="brandId"
                    value={brandId}
                    onChange={(e) => {
                      setBrandId(e.target.value);
                      setBrandError(null);
                    }}
                    dir="ltr"
                    placeholder="Found automatically"
                    aria-describedby="deliveroo-brand-help"
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  loading={fetchingBrand}
                  onClick={() => void fetchBrandId(locationId, siteId)}
                >
                  Get brand ID
                </Button>
              </div>
              {brandError ? (
                <p id="deliveroo-brand-help" role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                  {brandError}
                </p>
              ) : (
                <p id="deliveroo-brand-help" className="mt-1 text-xs text-text-faint">
                  Leave it empty and Requital asks Deliveroo for it.
                </p>
              )}
            </div>
            <Input label="Site id (if different)" name="siteId" value={siteId} onChange={(e) => setSiteId(e.target.value)} dir="ltr" />
            <div className="sm:col-span-2 lg:col-span-4">
              <Button type="submit" loading={saving}>Add location</Button>
            </div>
          </form>
        </Card>

        <Card className="space-y-3 lg:col-span-2">
          <h2 className="text-[15px] font-bold">Recent deliveries from Deliveroo</h2>
          {ready.deliveries.length === 0 ? (
            <p className="text-sm text-text-secondary">Nothing received yet.</p>
          ) : (
            <ScrollFade>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-start text-xs text-text-faint">
                    <th className="py-1 pe-4 font-medium">Received</th>
                    <th className="py-1 pe-4 font-medium">Type</th>
                    <th className="py-1 pe-4 font-medium">Event</th>
                    <th className="py-1 pe-4 font-medium">Status</th>
                    <th className="py-1 font-medium">Order</th>
                  </tr>
                </thead>
                <tbody>
                  {ready.deliveries.map((d, i) => (
                    <tr key={`${d.receivedAt}-${i}`} className="border-t border-gray-100 dark:border-white/5">
                      <td className="py-1.5 pe-4 whitespace-nowrap">{when(d.receivedAt)}</td>
                      <td className="py-1.5 pe-4">{d.source}</td>
                      <td className="py-1.5 pe-4 font-mono text-xs" dir="ltr">{d.eventType ?? "unknown"}</td>
                      <td className="py-1.5 pe-4">{d.status}</td>
                      <td className="py-1.5 font-mono text-xs" dir="ltr">{d.orderRef ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollFade>
          )}
        </Card>
      </div>
    </PageShell>
  );
}
