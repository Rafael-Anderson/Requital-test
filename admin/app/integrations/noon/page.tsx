"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Copy, RefreshCw, Upload } from "lucide-react";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import Checkbox from "@/components/ui/Checkbox";
import PageShell from "@/components/ui/PageShell";
import LoadFailed from "@/components/ui/LoadFailed";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/lib/dialogs";
import { useIntegrationReadiness } from "@/lib/useIntegrationReadiness";
import {
  createNoonWebhookCredentials,
  disconnectNoon,
  getNoonLog,
  getNoonStatus,
  listNoonOrders,
  listNoonProducts,
  listOutlets,
  mapNoonWarehouse,
  noonWebhookUrl,
  retryNoonOrder,
  saveNoonKey,
  syncNoonPrices,
  syncNoonStock,
  testNoonConnection,
  updateNoonSettings,
} from "@/lib/api";
import type { NoonLogRow, NoonProductRow, NoonRecentOrder, NoonStatus, Outlet } from "@/lib/types";

const COUNTRY_LABEL: Record<string, string> = { ae: "United Arab Emirates", sa: "Saudi Arabia" };
const REVIEW_LABEL: Record<string, string> = {
  pending: "In review",
  live: "Live",
  rejected: "Rejected",
  incomplete: "Missing details",
};
const ORDER_STATE_LABEL: Record<string, string> = {
  received: "Waiting to import",
  resync: "Updating",
  imported: "Imported",
  failed: "Could not import",
  ignored: "Nothing to fulfil",
};

function when(iso: string | null) {
  return iso ? new Date(iso).toLocaleString() : "Never";
}

function StatusLine({ status }: { status: NoonStatus }) {
  if (status.status === "credentials_rejected") {
    return (
      <p className="text-sm text-red-700 dark:text-red-400" role="alert">
        noon refused the key. Everything is paused until you upload a new key file or Test connection succeeds.
      </p>
    );
  }
  if (status.status === "rate_limited") {
    return (
      <p className="text-sm text-amber-700 dark:text-amber-400">
        noon asked us to slow down. Syncing resumes at {when(status.throttledUntil)}.
      </p>
    );
  }
  if (status.status === "connected") {
    return <p className="text-sm text-green-700 dark:text-green-400">Connected (checked {when(status.statusAt)}).</p>;
  }
  return <p className="text-sm text-text-secondary">Not tested yet.</p>;
}

// Integrations > noon. Shipped off: until the platform and the shop's feature
// are both on, the page says so and offers nothing to configure.
export default function NoonIntegrationPage() {
  const toast = useToast();
  const readiness = useIntegrationReadiness("noon");
  const [status, setStatus] = useState<NoonStatus | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [products, setProducts] = useState<NoonProductRow[]>([]);
  const [orders, setOrders] = useState<NoonRecentOrder[]>([]);
  const [log, setLog] = useState<NoonLogRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [projectCode, setProjectCode] = useState("");
  const [countries, setCountries] = useState<string[]>(["ae"]);
  const [markupAe, setMarkupAe] = useState("0");
  const [markupSa, setMarkupSa] = useState("0");
  const [buffer, setBuffer] = useState("0");
  const [webhook, setWebhook] = useState<{ url: string; apiKey: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const latest = useRef(0);

  const applyStatus = useCallback((s: NoonStatus) => {
    setStatus(s);
    setCountries(s.countries.length ? s.countries : ["ae"]);
    setMarkupAe(String(s.priceMarkup.ae ?? 0));
    setMarkupSa(String(s.priceMarkup.sa ?? 0));
    setBuffer(String(s.stockBuffer ?? 0));
  }, []);

  useEffect(() => {
    const mine = ++latest.current;
    getNoonStatus()
      .then((s) => {
        if (mine !== latest.current) return;
        setLoadError(false);
        applyStatus(s);
        if (!s.platformEnabled || !s.featureEnabled) return;
        listOutlets().then((o) => mine === latest.current && setOutlets(o)).catch(() => {});
        if (s.connected) {
          listNoonProducts().then((p) => mine === latest.current && setProducts(p)).catch(() => {});
          listNoonOrders().then((o) => mine === latest.current && setOrders(o)).catch(() => {});
          getNoonLog().then((l) => mine === latest.current && setLog(l)).catch(() => {});
        }
      })
      .catch((e: unknown) => {
        if (mine !== latest.current) return;
        // 404 = not available for this shop: shown as the calm "not available" state.
        if (e instanceof Error && /not (available|turned on)/i.test(e.message)) {
          setStatus({ platformEnabled: false, featureEnabled: false } as NoonStatus);
          return;
        }
        setLoadError(true);
      });
  }, [reloadKey, applyStatus]);

  async function act<T>(name: string, fn: () => Promise<T>, after?: (r: T) => void) {
    setBusy(name);
    try {
      const r = await fn();
      after?.(r);
    } catch (e) {
      toast(e instanceof Error ? e.message : "noon did not accept that", "error");
    } finally {
      setBusy(null);
    }
  }

  if (loadError) return <PageShell><LoadFailed what="the noon settings" onRetry={() => setReloadKey((k) => k + 1)} /></PageShell>;
  if (!status) return <PageShell><CardSkeleton /></PageShell>;

  if (!status.platformEnabled || !status.featureEnabled) {
    return (
      <PageShell>
        <Card>
          <h2 className="text-[15px] font-bold">noon marketplace</h2>
          <p className="mt-2 text-sm text-text-secondary">
            Sell your products on noon.com and receive noon orders here.{" "}
            {readiness?.message ??
              (!status.platformEnabled
                ? "noon isn't available yet. Contact Requital support."
                : "noon isn't turned on for your shop. Contact Requital support.")}
          </p>
        </Card>
      </PageShell>
    );
  }

  async function onKeyFile(file: File) {
    if (file.size > 20_000) {
      toast("That file is too big to be a noon key file", "error");
      return;
    }
    const text = await file.text();
    await act(
      "key",
      () => saveNoonKey({ keyFile: text, projectCode: projectCode.trim() || undefined, countries }),
      (r) => {
        applyStatus(r.status);
        toast(r.ok ? `Connected. ${r.warehouses} warehouse(s) found.` : r.message, r.ok ? undefined : "error");
        setReloadKey((k) => k + 1);
      },
    );
  }

  const keyInput = (
    <input
      ref={fileRef}
      type="file"
      accept="application/json,.json"
      className="hidden"
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) void onKeyFile(f);
      }}
    />
  );

  return (
    <PageShell variant="wide">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <Card className="space-y-4">
          <div>
            <h2 className="text-[15px] font-bold">Connection</h2>
            <p className="mt-1 text-xs text-text-faint">
              Your noon API key file (.json) from noon&apos;s API access page. It is stored encrypted and never shown again.
            </p>
          </div>
          {status.connected ? (
            <div className="space-y-2 text-sm">
              <p>
                Key ending <span className="font-mono" dir="ltr">{status.keyIdLast4}</span>, project{" "}
                <span className="font-mono" dir="ltr">{status.projectCode}</span>
              </p>
              <StatusLine status={status} />
              {status.lastError && status.status !== "credentials_rejected" && (
                <p className="text-xs text-text-secondary">Last problem: {status.lastError}</p>
              )}
            </div>
          ) : (
            <Input label="Project code (optional, read from the file)" value={projectCode} onChange={(e) => setProjectCode(e.target.value)} dir="ltr" />
          )}
          <fieldset>
            <legend className="mb-1.5 text-[13px] font-medium text-text-secondary">Countries</legend>
            <div className="flex flex-wrap gap-4">
              {(["ae", "sa"] as const).map((c) => (
                <Checkbox
                  key={c}
                  label={COUNTRY_LABEL[c]}
                  checked={countries.includes(c)}
                  onChange={(e) =>
                    setCountries((prev) => (e.target.checked ? [...new Set([...prev, c])] : prev.filter((x) => x !== c)))
                  }
                />
              ))}
            </div>
          </fieldset>
          {keyInput}
          <div className="flex flex-wrap gap-2">
            <Button variant={status.connected ? "secondary" : "primary"} loading={busy === "key"} onClick={() => fileRef.current?.click()}>
              <Upload className="size-4 me-1.5 -mt-0.5 inline" aria-hidden="true" />
              {status.connected ? "Replace key file" : "Upload key file"}
            </Button>
            {status.connected && (
              <>
                <Button
                  variant="secondary"
                  loading={busy === "test"}
                  onClick={() =>
                    act("test", testNoonConnection, (r) => {
                      applyStatus(r.status);
                      toast(r.ok ? `Connected. ${r.warehouses} warehouse(s) found.` : r.message, r.ok ? undefined : "error");
                    })
                  }
                >
                  Test connection
                </Button>
                <Button
                  variant="secondary"
                  loading={busy === "countries"}
                  onClick={() => act("countries", () => updateNoonSettings({ countries }), applyStatus)}
                >
                  Save countries
                </Button>
                <Button
                  variant="secondary"
                  loading={busy === "disconnect"}
                  onClick={async () => {
                    const ok = await confirmDialog({
                      message: "Disconnect noon? Syncing stops and the key is deleted. Orders already imported stay.",
                      confirmLabel: "Disconnect",
                      destructive: true,
                    });
                    if (ok) await act("disconnect", disconnectNoon, (s) => { applyStatus(s); setReloadKey((k) => k + 1); });
                  }}
                >
                  Disconnect
                </Button>
              </>
            )}
          </div>
        </Card>

        {status.connected && (
          <Card className="space-y-4">
            <div>
              <h2 className="text-[15px] font-bold">Warehouses and orders</h2>
              <p className="mt-1 text-xs text-text-faint">
                Map each noon warehouse to the outlet that fulfils it. Its stock goes to noon and its orders arrive there.
              </p>
            </div>
            {status.warehouses.length === 0 ? (
              <p className="text-sm text-text-secondary">No warehouses yet. Create one in noon Seller Lab, then press Test connection.</p>
            ) : (
              <ul className="space-y-3">
                {status.warehouses.map((w) => (
                  <li key={w.warehouseCode} className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-end">
                    <p className="text-sm">
                      {w.name ?? w.warehouseCode} <span className="text-text-faint font-mono text-xs" dir="ltr">{w.warehouseCode}</span>
                    </p>
                    <Select
                      aria-label={`Outlet for ${w.name ?? w.warehouseCode}`}
                      value={w.outletId ?? ""}
                      onChange={(e) =>
                        act("wh", () => mapNoonWarehouse(w.warehouseCode, e.target.value ? Number(e.target.value) : null), applyStatus)
                      }
                    >
                      <option value="">Not mapped</option>
                      {outlets.map((o) => (
                        <option key={o.id} value={o.id}>{o.name}</option>
                      ))}
                    </Select>
                  </li>
                ))}
              </ul>
            )}
            <div className="border-t border-border dark:border-white/10 pt-4 space-y-2">
              <p className="text-sm">
                Webhook {status.webhookConfigured ? "set up" : "not set up yet"}. Paste the URL and API key into your warehouse in noon Seller Lab.
              </p>
              {webhook && (
                <div className="space-y-2 rounded-lg bg-black/[0.03] dark:bg-white/5 p-3 text-xs" role="status">
                  <p className="font-medium">Copy these now: the API key is shown only once.</p>
                  {[["Webhook URL", webhook.url], ["API key", webhook.apiKey]].map(([label, value]) => (
                    <div key={label} className="flex items-center gap-2 min-w-0">
                      <span className="w-24 shrink-0 text-text-secondary">{label}</span>
                      <code className="truncate flex-1" dir="ltr">{value}</code>
                      <button
                        type="button"
                        aria-label={`Copy ${label}`}
                        className="inline-flex size-7 items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                        onClick={() => navigator.clipboard?.writeText(value).then(() => toast(`${label} copied`))}
                      >
                        <Copy className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <Button
                variant="secondary"
                size="sm"
                loading={busy === "webhook"}
                onClick={async () => {
                  if (status.webhookConfigured) {
                    const ok = await confirmDialog({
                      message: "Create a new webhook URL and API key? The old ones stop working until you paste the new ones into Seller Lab.",
                      confirmLabel: "Create new",
                    });
                    if (!ok) return;
                  }
                  await act("webhook", createNoonWebhookCredentials, (r) => {
                    setWebhook({ url: noonWebhookUrl(r.webhookPath), apiKey: r.apiKey });
                    setStatus((s) => (s ? { ...s, webhookConfigured: true } : s));
                  });
                }}
              >
                {status.webhookConfigured ? "Create new webhook credentials" : "Create webhook credentials"}
              </Button>
            </div>
          </Card>
        )}

        {status.connected && (
          <Card className="space-y-4">
            <div>
              <h2 className="text-[15px] font-bold">Prices and stock</h2>
              <p className="mt-1 text-xs text-text-faint">
                noon gets your Requital price plus the markup, and each outlet&apos;s stock minus the safety buffer. Only changes are sent, every 5 minutes; stock is checked against noon every 15 minutes.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {countries.includes("ae") && <Input label="Markup UAE (%)" type="number" min={0} max={500} value={markupAe} onChange={(e) => setMarkupAe(e.target.value)} />}
              {countries.includes("sa") && <Input label="Markup Saudi (%)" type="number" min={0} max={500} value={markupSa} onChange={(e) => setMarkupSa(e.target.value)} />}
              <Input label="Safety buffer (units)" type="number" min={0} value={buffer} onChange={(e) => setBuffer(e.target.value)} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                loading={busy === "settings"}
                onClick={() =>
                  act("settings", () => updateNoonSettings({ priceMarkup: { ae: Number(markupAe) || 0, sa: Number(markupSa) || 0 }, stockBuffer: Math.max(0, Math.floor(Number(buffer) || 0)) }), (s) => {
                    applyStatus(s);
                    toast("Saved");
                  })
                }
              >
                Save
              </Button>
              <Button variant="secondary" loading={busy === "prices"} onClick={() => act("prices", () => syncNoonPrices(true), (r) => toast(r.skipped ? `Prices not sent (${r.skipped})` : `${r.sent} price(s) sent to noon`))}>
                <RefreshCw className="size-4 me-1.5 -mt-0.5 inline" aria-hidden="true" />
                Sync prices now
              </Button>
              <Button variant="secondary" loading={busy === "stock"} onClick={() => act("stock", () => syncNoonStock(true), (r) => toast(r.skipped ? `Stock not sent (${r.skipped})` : `${r.sent} stock level(s) sent to noon`))}>
                <RefreshCw className="size-4 me-1.5 -mt-0.5 inline" aria-hidden="true" />
                Sync stock now
              </Button>
            </div>
            <p className="text-xs text-text-secondary">
              Prices last sent {when(status.lastPriceSyncAt)}. Stock last sent {when(status.lastStockSyncAt)}, checked {when(status.lastStockReconcileAt)}.
            </p>
          </Card>
        )}

        {status.connected && (
          <Card className="space-y-3">
            <h2 className="text-[15px] font-bold">Products on noon</h2>
            {products.length === 0 ? (
              <p className="text-sm text-text-secondary">
                No products yet. Open a product and turn on &quot;Sell on noon&quot;, or select products in{" "}
                <Link href="/products" className="underline underline-offset-2">Products</Link> and send them.
              </p>
            ) : (
              <ul className="divide-y divide-border dark:divide-white/10 text-sm">
                {products.map((p) => (
                  <li key={`${p.productId}-${p.variantId ?? 0}`} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <Link href={`/products/${p.productId}/edit`} className="min-w-0 truncate hover:underline">
                      {p.name} <span className="text-text-faint font-mono text-xs" dir="ltr">{p.partnerSku}</span>
                    </Link>
                    <span className={`text-xs ${p.reviewStatus === "rejected" ? "text-red-700 dark:text-red-400" : "text-text-secondary"}`}>
                      {!p.enabled ? "Off" : p.reviewStatus ? REVIEW_LABEL[p.reviewStatus] ?? p.reviewStatus : "Not sent yet"}
                    </span>
                    {p.rejectionReasons.length > 0 && <p className="w-full text-xs text-red-700 dark:text-red-400">{p.rejectionReasons.join(". ")}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        {status.connected && (
          <Card className="space-y-3">
            <h2 className="text-[15px] font-bold">noon orders</h2>
            <p className="text-xs text-text-faint">Last order received {when(status.lastOrderAt)}.</p>
            {orders.length === 0 ? (
              <p className="text-sm text-text-secondary">No noon orders yet.</p>
            ) : (
              <ul className="divide-y divide-border dark:divide-white/10 text-sm">
                {orders.map((o) => (
                  <li key={o.orderNr} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs" dir="ltr">{o.orderNr}</span>
                    {o.orderId ? (
                      <Link href={`/orders/${o.orderId}`} className="underline underline-offset-2">Order #{o.shopOrderNumber}</Link>
                    ) : (
                      <span className="text-text-secondary">{ORDER_STATE_LABEL[o.state] ?? o.state}</span>
                    )}
                    {o.state === "failed" && (
                      <Button size="sm" variant="secondary" loading={busy === `retry-${o.orderNr}`} onClick={() => act(`retry-${o.orderNr}`, () => retryNoonOrder(o.orderNr), () => toast("Will try again within a minute"))}>
                        Try again
                      </Button>
                    )}
                    {o.lastError && <p className="w-full text-xs text-text-secondary">{o.lastError}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        {status.connected && (
          <Card className="space-y-3 lg:col-span-2">
            <h2 className="text-[15px] font-bold">Sync log</h2>
            {log.length === 0 ? (
              <p className="text-sm text-text-secondary">Nothing sent yet.</p>
            ) : (
              <ul className="divide-y divide-border dark:divide-white/10 text-xs">
                {log.slice(0, 30).map((l, i) => (
                  <li key={i} className="py-1.5 flex flex-wrap gap-x-3 gap-y-0.5">
                    <span className="text-text-faint">{when(l.createdAt)}</span>
                    <span className="font-medium">{l.kind}</span>
                    <span className={l.ok ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}>{l.ok ? "OK" : "Failed"}</span>
                    {l.itemCount !== null && <span>{l.itemCount} item(s)</span>}
                    {l.detail && <span className="text-text-secondary">{l.detail}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
      </div>
    </PageShell>
  );
}
