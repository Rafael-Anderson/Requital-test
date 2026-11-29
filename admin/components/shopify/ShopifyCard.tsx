"use client";

import { useEffect, useState } from "react";
import { CircleHelp, RefreshCw, Unplug } from "lucide-react";
import {
  connectShopify,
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
import Input from "@/components/ui/Input";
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

// Mirrors the backend's normaliseShopDomain closely enough to help the merchant
// before a round trip; the server is the real check.
export function looksLikeShopDomain(input: string): boolean {
  const s = input.trim().toLowerCase().replace(/^https?:\/\//, "").split(/[/?#]/)[0];
  return /^[a-z0-9][a-z0-9-]{0,59}(\.myshopify\.com)?$/.test(s);
}

function backfillLine(b: ShopifyStore["backfill"]): string | null {
  if (b.status === "running") return `Importing the last 60 days: ${b.imported} imported, ${b.skipped} already here.`;
  if (b.status === "done") return `Last import: ${b.imported} imported, ${b.skipped} already here${b.failed ? `, ${b.failed} could not be read` : ""}.`;
  if (b.status === "failed") return b.error ? `Import stopped: ${b.error}` : "Import stopped.";
  return null;
}

// Settings > Integrations > Sales channels: the merchant's own Shopify store.
// Rendered only when the platform turned Shopify on for the shop.
export default function ShopifyCard({ initial }: { initial: ShopifyStatus }) {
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
  const [domain, setDomain] = useState(initial.store?.shopDomain ?? "");
  const [outletId, setOutletId] = useState<string>("");
  const [connecting, setConnecting] = useState(false);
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
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${CHIP.neutral}`}>Coming soon</span>
        </div>
        <p className="mt-1 text-[13px] text-text-secondary dark:text-zinc-300">
          Connecting a Shopify store is being set up on Requital. Nothing to do yet.
        </p>
      </Card>
    );
  }

  async function connect(target: string) {
    setError(null);
    if (!looksLikeShopDomain(target)) {
      setError("Enter your store address ending in .myshopify.com");
      return;
    }
    setConnecting(true);
    try {
      const { authorizeUrl } = await connectShopify(target.trim(), outletId ? Number(outletId) : undefined);
      window.location.href = authorizeUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the connection");
      setConnecting(false);
    }
  }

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
            <span data-testid="shopify-status" className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${CHIP[pill.tone]}`}>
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
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              label="Shopify store address"
              placeholder="your-store.myshopify.com"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
            />
            {outlets.length > 1 && (
              <Select label="Orders go to" value={outletId} onChange={(e) => setOutletId(e.target.value)}>
                <option value="">{outlets[0]?.name ?? "First outlet"}</option>
                {outlets.slice(1).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            )}
          </div>
          {error && <InlineErrorMessage>{error}</InlineErrorMessage>}
          <div className="mt-3">
            <Button variant="primary" onClick={() => connect(domain)} loading={connecting} disabled={connecting}>
              Connect
            </Button>
          </div>
        </>
      ) : (
        <>
          {store.status === "needs_reauth" && (
            <div role="alert" className="mt-3 rounded-[10px] bg-warning-bg px-3 py-2 text-[13px] text-warning-text dark:bg-amber-500/15 dark:text-amber-400">
              Requital lost access to your Shopify store. New orders still arrive, but delivered and cancelled orders are not sent to
              Shopify until you reconnect.
            </div>
          )}
          <dl className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div className="min-w-0">
              <dt className="text-[11.5px] font-semibold uppercase tracking-wide text-text-faint">Store</dt>
              <dd className="mt-0.5 break-words text-text-primary dark:text-zinc-100">
                {store.shopName ?? store.shopDomain}
                {store.shopName && <span className="block font-mono text-xs text-text-muted">{store.shopDomain}</span>}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11.5px] font-semibold uppercase tracking-wide text-text-faint">Last sync</dt>
              <dd className="mt-0.5 text-text-primary dark:text-zinc-100">{store.lastSyncAt ? relativeTime(store.lastSyncAt) : "Not yet"}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11.5px] font-semibold uppercase tracking-wide text-text-faint">Permissions</dt>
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
            <p className="mt-1 text-xs text-text-faint">Off: Shopify does not email the customer when Requital marks an order fulfilled.</p>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {store.status === "needs_reauth" ? (
              <Button variant="primary" onClick={() => connect(store.shopDomain)} loading={connecting} disabled={connecting}>
                Reconnect
              </Button>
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
