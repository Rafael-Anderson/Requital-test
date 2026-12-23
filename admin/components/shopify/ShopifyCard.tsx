"use client";

import { useIntegrationReadiness } from "@/lib/useIntegrationReadiness";
import { useEffect, useState } from "react";
import { CircleHelp, ExternalLink, KeyRound, RefreshCw, Unplug } from "lucide-react";
import {
  createShopifyLinkCode,
  disconnectShopify,
  getShopifyStatus,
  listOutlets,
  syncShopify,
  updateShopifySettings,
} from "@/lib/api";
import { relativeTime } from "@/lib/format";
import type { Outlet, ShopifyStatus, ShopifyStore } from "@/lib/types";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import Modal from "@/components/ui/Modal";
import Select from "@/components/ui/Select";
import Toggle from "@/components/ui/Toggle";
import { useToast } from "@/components/ui/Toast";
import { CHIP } from "@/components/channels/ChannelBadges";
import ShopifyGuideModal from "@/components/shopify/ShopifyGuideModal";

const STATUS_PILL: Record<ShopifyStore["status"], { label: string; tone: keyof typeof CHIP }> = {
  connected: { label: "Connected", tone: "accent" },
  needs_reauth: { label: "Needs reconnecting", tone: "warning" },
  disconnected: { label: "Disconnected", tone: "neutral" },
};

function backfillLine(b: ShopifyStore["backfill"]): string | null {
  if (b.status === "running") return `Importing the last 60 days: ${b.imported} imported, ${b.skipped} already here.`;
  if (b.status === "done") return `Last import: ${b.imported} imported, ${b.skipped} already here${b.failed ? `, ${b.failed} could not be read` : ""}.`;
  if (b.status === "failed") return b.error ? `Import stopped: ${b.error}` : "Import stopped.";
  return null;
}

// Integrations > Sales channels: the merchant's own Shopify store.
// Rendered only when the platform turned Shopify on for the shop.
export default function ShopifyCard({ initial }: { initial: ShopifyStatus }) {
  const readiness = useIntegrationReadiness("shopify");
  const toast = useToast();
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  useEffect(() => {
    let live = true;
    // Only to offer an outlet choice; without it the server picks the first.
    listOutlets()
      .then((o) => live && setOutlets(o))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const [status, setStatus] = useState(initial);
  const [outletId, setOutletId] = useState<string>("");
  const [creatingCode, setCreatingCode] = useState(false);
  const [linkCode, setLinkCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [savingNotify, setSavingNotify] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [guide, setGuide] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const store = status.store;
  const running = store?.backfill.status === "running";

  // While an import runs, the card follows its progress.
  useEffect(() => {
    if (!running) return;
    let live = true;
    const t = setInterval(() => {
      getShopifyStatus()
        .then((s) => live && setStatus(s))
        .catch(() => {});
    }, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [running]);

  if (!status.available) {
    return (
      <Card>
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50">Shopify</h3>
          <span className={`rounded-full px-2 py-0.5 text-[11px] max-md:text-xs font-bold ${CHIP.neutral}`}>Coming soon</span>
        </div>
        <p className="mt-1 text-[13px] text-text-secondary dark:text-zinc-300">
          {readiness?.message ?? "Shopify isn't available yet. Contact Requital support."}
        </p>
      </Card>
    );
  }

  // Installs start in the Shopify App Store (Shopify requirement); Requital
  // never asks for the store address. The store is then linked with this code.
  async function getLinkCode() {
    setError(null);
    setCreatingCode(true);
    try {
      setLinkCode(await createShopifyLinkCode(outletId ? Number(outletId) : undefined));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create a link code");
    } finally {
      setCreatingCode(false);
    }
  }

  // After the merchant enters the code in Shopify, follow the link here.
  useEffect(() => {
    if (!linkCode) return;
    let live = true;
    const t = setInterval(() => {
      getShopifyStatus()
        .then((s) => {
          if (!live) return;
          setStatus(s);
          if (s.store && s.store.status !== "disconnected") setLinkCode(null);
        })
        .catch(() => {});
    }, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [linkCode]);

  async function sync() {
    setSyncing(true);
    try {
      const s = await syncShopify();
      setStatus((cur) => ({ ...cur, store: s }));
      toast("Sync started. Orders from the last 60 days are being imported.");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not start the sync", "error");
    } finally {
      setSyncing(false);
    }
  }

  async function setNotify(next: boolean) {
    setSavingNotify(true);
    try {
      const s = await updateShopifySettings(next);
      setStatus((cur) => ({ ...cur, store: s }));
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save the setting", "error");
    } finally {
      setSavingNotify(false);
    }
  }

  async function disconnect() {
    setDisconnecting(true);
    try {
      await disconnectShopify();
      setStatus(await getShopifyStatus());
      setConfirmDisconnect(false);
      toast("Shopify disconnected. Your imported orders stay in Requital.");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not disconnect", "error");
    } finally {
      setDisconnecting(false);
    }
  }

  const connected = store && store.status !== "disconnected";
  const pill = store ? STATUS_PILL[store.status] : null;
  const progress = store ? backfillLine(store.backfill) : null;

  return (
    <Card data-testid="shopify-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50">Shopify</h3>
          {connected && pill && (
            <span data-testid="shopify-status" className={`rounded-full px-2 py-0.5 text-[11px] max-md:text-xs font-bold ${CHIP[pill.tone]}`}>
              {pill.label}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setGuide(true)}
          className="inline-flex items-center gap-1 text-[13px] font-medium text-accent-text hover:underline dark:text-accent"
        >
          <CircleHelp className="size-4" aria-hidden="true" />
          How to connect
        </button>
      </div>

      {!connected ? (
        <>
          <p className="mt-1 text-[13px] text-text-secondary dark:text-zinc-300">
            Bring your Shopify orders into Requital. Delivered orders are marked fulfilled in Shopify.
          </p>
          <ol className="mt-3 list-decimal space-y-1 ps-5 text-[13px] text-text-secondary dark:text-zinc-300">
            <li>
              {status.install?.appStoreUrl
                ? "Install Requital on your Shopify store with the button below."
                : "Install the Requital app on your Shopify store. The App Store listing is not public yet: ask Requital support for the install link."}
            </li>
            <li>Get a link code here.</li>
            <li>Enter the code in the Requital app inside your Shopify admin.</li>
          </ol>
          {outlets.length > 1 && (
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Select label="Orders go to" value={outletId} onChange={(e) => setOutletId(e.target.value)}>
                <option value="">{outlets[0]?.name ?? "First outlet"}</option>
                {outlets.slice(1).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {linkCode && (
            <div data-testid="shopify-link-code" className="mt-3 rounded-[10px] border border-border bg-page px-3 py-2 dark:border-white/15 dark:bg-white/5">
              <p className="text-[11.5px] max-md:text-xs font-semibold uppercase tracking-wide text-text-faint">Link code</p>
              <p className="mt-0.5 select-all font-mono text-xl font-bold tracking-widest text-text-primary dark:text-zinc-50">{linkCode.code}</p>
              <p className="mt-1 text-xs text-text-muted dark:text-zinc-400">
                Enter it in the Requital app in your Shopify admin. It works once and expires {relativeTime(linkCode.expiresAt)}.
              </p>
            </div>
          )}
          {error && <InlineErrorMessage>{error}</InlineErrorMessage>}
          <div className="mt-3 flex flex-wrap gap-2">
            {status.install?.appStoreUrl && (
              <a
                href={status.install.appStoreUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 py-2 text-sm font-semibold text-text-primary hover:bg-page dark:border-white/15 dark:bg-transparent dark:text-zinc-100 dark:hover:bg-white/10"
              >
                <ExternalLink className="size-4" aria-hidden="true" />
                Install on Shopify
              </a>
            )}
            <Button variant="primary" onClick={getLinkCode} loading={creatingCode} disabled={creatingCode}>
              <KeyRound className="size-4" aria-hidden="true" />
              {linkCode ? "Get a new code" : "Get link code"}
            </Button>
          </div>
        </>
      ) : (
        <>
          {store.status === "needs_reauth" && (
            <div role="alert" className="mt-3 rounded-[10px] bg-warning-bg px-3 py-2 text-[13px] text-warning-text dark:bg-amber-500/15 dark:text-amber-400">
              Requital lost access to your Shopify store. New orders still arrive, but delivered and cancelled orders are not sent to
              Shopify until you reconnect. Opening the Requital app in your Shopify admin reconnects it.
            </div>
          )}
          <dl className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div className="min-w-0">
              <dt className="text-[11.5px] max-md:text-xs font-semibold uppercase tracking-wide text-text-faint">Store</dt>
              <dd className="mt-0.5 break-words text-text-primary dark:text-zinc-100">
                {store.shopName ?? store.shopDomain}
                {store.shopName && <span className="block font-mono text-xs text-text-muted">{store.shopDomain}</span>}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11.5px] max-md:text-xs font-semibold uppercase tracking-wide text-text-faint">Last sync</dt>
              <dd className="mt-0.5 text-text-primary dark:text-zinc-100">{store.lastSyncAt ? relativeTime(store.lastSyncAt) : "Not yet"}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11.5px] max-md:text-xs font-semibold uppercase tracking-wide text-text-faint">Permissions</dt>
              <dd className="mt-0.5 break-words font-mono text-xs text-text-secondary dark:text-zinc-300">
                {store.scopes.length ? store.scopes.join(", ") : "None recorded"}
              </dd>
            </div>
          </dl>
          {progress && (
            <p data-testid="shopify-backfill" className="mt-3 text-[13px] text-text-secondary dark:text-zinc-300">
              {progress}
            </p>
          )}
          <div className="mt-3">
            <Toggle
              checked={store.notifyCustomerOnFulfil}
              onChange={setNotify}
              disabled={savingNotify}
              label="Notify customer when fulfilled"
            />
            <p data-testid="shopify-notify-help" className="mt-1 text-xs text-text-faint">
              {store.notifyCustomerOnFulfil
                ? "On: Shopify emails the customer its shipping confirmation when Requital marks an order fulfilled."
                : "Off: Shopify does not email the customer when Requital marks an order fulfilled."}
            </p>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {store.status === "needs_reauth" ? (
              status.install?.adminAppUrl ? (
                <a
                  href={status.install.adminAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-[10px] bg-accent px-3 py-2 text-sm font-semibold text-white hover:bg-accent-hover"
                >
                  <ExternalLink className="size-4" aria-hidden="true" />
                  Reconnect in Shopify
                </a>
              ) : (
                <p className="text-[13px] text-text-secondary dark:text-zinc-300">Open the Requital app in your Shopify admin to reconnect.</p>
              )
            ) : (
              <Button variant="secondary" onClick={sync} loading={syncing} disabled={syncing || running}>
                <RefreshCw className="size-4" aria-hidden="true" />
                Sync again
              </Button>
            )}
            <Button variant="danger" onClick={() => setConfirmDisconnect(true)}>
              <Unplug className="size-4" aria-hidden="true" />
              Disconnect
            </Button>
          </div>
          {error && <InlineErrorMessage>{error}</InlineErrorMessage>}
        </>
      )}

      {guide && <ShopifyGuideModal onClose={() => setGuide(false)} />}
      {confirmDisconnect && (
        <Modal
          onClose={() => setConfirmDisconnect(false)}
          size="sm"
          title="Disconnect Shopify?"
          footer={(close) => (
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={close}>
                Keep connected
              </Button>
              <Button variant="danger" onClick={disconnect} loading={disconnecting} disabled={disconnecting}>
                Disconnect
              </Button>
            </div>
          )}
        >
          <p className="text-sm text-text-secondary dark:text-zinc-300">
            New Shopify orders stop coming into Requital and nothing is sent back to Shopify. Orders already imported stay here. To
            remove the app completely, also uninstall it in your Shopify admin.
          </p>
        </Modal>
      )}
    </Card>
  );
}
