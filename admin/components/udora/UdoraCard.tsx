"use client";

import { useEffect, useState } from "react";
import { CircleHelp, PlugZap, RefreshCw, Unplug } from "lucide-react";
import {
  ApiError,
  connectUdora,
  disconnectUdora,
  listOutlets,
  listUdoraShops,
  pickUdoraShop,
  setUdoraWriteBack,
  syncUdora,
  testUdora,
  udoraWebhookUrl,
} from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { confirmDialog } from "@/lib/dialogs";
import type { Outlet, UdoraShop, UdoraView } from "@/lib/types";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import Select from "@/components/ui/Select";
import Toggle from "@/components/ui/Toggle";
import { useToast } from "@/components/ui/Toast";
import { CHIP } from "@/components/channels/ChannelBadges";
import WebhookUrlCard from "@/components/WebhookUrlCard";
import UdoraGuideModal from "@/components/udora/UdoraGuideModal";

const STATUS_PILL: Record<UdoraView["status"], { label: string; tone: keyof typeof CHIP }> = {
  connected: { label: "Connected", tone: "accent" },
  needs_shop: { label: "Choose your Udora shop", tone: "warning" },
  disconnected: { label: "Not connected", tone: "neutral" },
};

const PASTE_HINT = "Paste from your Udora seller account.";

// Integrations > Sales channels: the merchant's Udora (Flowwow) seller account.
// The page renders this only when the platform turned Udora on for the shop.
export default function UdoraCard({ initial }: { initial: UdoraView }) {
  const toast = useToast();
  const [view, setView] = useState(initial);
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [shops, setShops] = useState<UdoraShop[]>([]);
  const [pickedShop, setPickedShop] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [outletId, setOutletId] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "connect" | "pick" | "test" | "sync" | "writeback" | "disconnect">(null);
  const [replacing, setReplacing] = useState(false);
  const [guide, setGuide] = useState(false);

  useEffect(() => {
    let live = true;
    listOutlets()
      .then((o) => live && setOutlets(o))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  // A token that sees several Udora shops: load them for the picker.
  useEffect(() => {
    if (view.status !== "needs_shop") return;
    let live = true;
    listUdoraShops()
      .then((s) => live && setShops(s))
      .catch((err) => live && setError(err instanceof Error ? err.message : "Could not load your Udora shops"));
    return () => {
      live = false;
    };
  }, [view.status]);

  const showForm = view.status === "disconnected" || replacing;

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    if (!apiToken.trim()) {
      setFieldErrors({ apiToken: "Paste your Udora API token." });
      return;
    }
    setBusy("connect");
    try {
      const r = await connectUdora({
        apiToken,
        ...(webhookSecret.trim() ? { webhookSecret } : {}),
        ...(outletId ? { outletId: Number(outletId) } : {}),
      });
      setView(r.view);
      setShops(r.shops);
      setApiToken("");
      setWebhookSecret("");
      setReplacing(false);
      toast(r.view.status === "connected" ? "Udora connected" : "Choose which Udora shop belongs to this shop");
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors) setFieldErrors(err.fieldErrors);
      setError(err instanceof Error ? err.message : "Could not connect Udora");
    } finally {
      setBusy(null);
    }
  }

  async function pick() {
    if (!pickedShop) return;
    setError(null);
    setBusy("pick");
    try {
      setView(await pickUdoraShop(Number(pickedShop)));
      toast("Udora shop saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the Udora shop");
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    setBusy("test");
    try {
      const r = await testUdora();
      toast(r.message, r.ok ? "success" : "error");
      if (r.ok && view.credentialStatus) setView((v) => ({ ...v, credentialStatus: null, credentialStatusAt: null }));
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not test the connection", "error");
    } finally {
      setBusy(null);
    }
  }

  async function sync() {
    setBusy("sync");
    try {
      const r = await syncUdora();
      toast(r.message);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not start the sync", "error");
    } finally {
      setBusy(null);
    }
  }

  async function changeWriteBack(on: boolean) {
    if (on) {
      const ok = await confirmDialog({
        title: "Turn on write-back?",
        message:
          "Requital will tell Udora when you accept, cancel, send out or deliver a Udora order, and can send photos. Cancelling a Udora order in Requital will then refuse it in Udora, with the reason you choose. Do this only once you work Udora orders in Requital instead of in your Udora account.",
        confirmLabel: "Turn on",
      });
      if (!ok) return;
    }
    setBusy("writeback");
    try {
      setView(await setUdoraWriteBack(on));
      toast(on ? "Write-back is on" : "Write-back is off");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not change write-back", "error");
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    const ok = await confirmDialog({
      title: "Disconnect Udora?",
      message:
        "New Udora orders stop arriving and your saved token and secret are deleted. Orders already imported stay. Remove the webhook address in your Udora account too.",
      confirmLabel: "Disconnect",
      destructive: true,
    });
    if (!ok) return;
    setBusy("disconnect");
    try {
      setView(await disconnectUdora());
      setReplacing(false);
      toast("Udora disconnected");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not disconnect", "error");
    } finally {
      setBusy(null);
    }
  }

  const pill = STATUS_PILL[view.status];
  const webhookUrl = view.webhookPath ? udoraWebhookUrl(view.webhookPath) : null;

  return (
    <Card className="space-y-4" data-testid="udora-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50">Udora</h3>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${CHIP[pill.tone]}`} data-testid="udora-status">
            {pill.label}
          </span>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={() => setGuide(true)}>
          <CircleHelp className="size-3.5" />
          How to connect
        </Button>
      </div>
      <p className="text-[13px] text-text-secondary dark:text-zinc-300">
        Receive your Udora (Flowwow) orders in Requital, next to your other orders.
      </p>

      {view.credentialStatus === "rejected" && (
        <div role="alert" className={`rounded-md px-3 py-2 text-[13px] ${CHIP.danger}`} data-testid="udora-rejected">
          Udora refused the saved API token. Create a new token in your Udora account and press Replace token.
        </div>
      )}

      {view.status !== "disconnected" && (
        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-[13px] sm:grid-cols-2">
          {view.udoraShop && (
            <div className="flex gap-2">
              <dt className="text-text-secondary dark:text-zinc-400">Udora shop</dt>
              <dd className="font-medium text-text-primary dark:text-zinc-100">
                {view.udoraShop.name ?? `Shop ${view.udoraShop.id}`}
              </dd>
            </div>
          )}
          <div className="flex gap-2">
            <dt className="text-text-secondary dark:text-zinc-400">Last sync</dt>
            <dd className="text-text-primary dark:text-zinc-100">{view.lastSyncAt ? relativeTime(view.lastSyncAt) : "Not yet"}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-text-secondary dark:text-zinc-400">Last webhook</dt>
            <dd className="text-text-primary dark:text-zinc-100">
              {view.lastWebhookAt ? relativeTime(view.lastWebhookAt) : "None received yet"}
            </dd>
          </div>
          {view.lastError && (
            <div className="flex gap-2 sm:col-span-2">
              <dt className="text-text-secondary dark:text-zinc-400">Last problem</dt>
              <dd className="text-text-primary dark:text-zinc-100">{view.lastError}</dd>
            </div>
          )}
        </dl>
      )}

      {view.status === "needs_shop" && !replacing && (
        <div className="space-y-2" data-testid="udora-shop-picker">
          <p className="text-[13px] text-text-secondary dark:text-zinc-300">
            This token can see more than one Udora shop. Choose the one whose orders belong to this shop.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <Select
              label="Udora shop"
              value={pickedShop}
              onChange={(e) => setPickedShop(e.target.value)}
            >
              <option value="">Choose a shop</option>
              {shops.map((s) => (
                <option key={s.shopId} value={String(s.shopId)}>
                  {s.name}
                  {s.currency ? ` (${s.currency})` : ""}
                </option>
              ))}
            </Select>
            <Button type="button" variant="primary" onClick={pick} loading={busy === "pick"} disabled={!pickedShop || busy !== null}>
              Use this shop
            </Button>
          </div>
        </div>
      )}

      {showForm && (
        <form onSubmit={connect} className="space-y-3" data-testid="udora-connect-form" autoComplete="off">
          <Input
            label="API token"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={apiToken}
            onChange={(e) => setApiToken(e.target.value)}
            error={fieldErrors.apiToken}
            placeholder={PASTE_HINT}
          />
          <p className="-mt-2 text-xs text-text-faint">{PASTE_HINT} Profile, then API integration.</p>
          <Input
            label="Webhook signing secret (optional)"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={webhookSecret}
            onChange={(e) => setWebhookSecret(e.target.value)}
            error={fieldErrors.webhookSecret}
            placeholder={PASTE_HINT}
          />
          <p className="-mt-2 text-xs text-text-faint">
            Only if you set a signing secret for webhooks in Udora. With a secret saved, Requital refuses any webhook that is not signed with it.
          </p>
          {outlets.length > 1 && (
            <Select label="Outlet for Udora orders" value={outletId} onChange={(e) => setOutletId(e.target.value)}>
              <option value="">First outlet</option>
              {outlets.map((o) => (
                <option key={o.id} value={String(o.id)}>
                  {o.name}
                </option>
              ))}
            </Select>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" loading={busy === "connect"} disabled={busy !== null}>
              <PlugZap className="size-3.5" />
              {replacing ? "Save new token" : "Connect"}
            </Button>
            {replacing && (
              <Button type="button" variant="secondary" onClick={() => setReplacing(false)} disabled={busy !== null}>
                Keep the current token
              </Button>
            )}
          </div>
          {replacing && (
            <p className="text-xs text-text-faint">Saving a new token turns write-back off until you turn it on again.</p>
          )}
        </form>
      )}

      {error && <InlineErrorMessage>{error}</InlineErrorMessage>}

      {view.status === "connected" && (
        <>
          <WebhookUrlCard provider="Udora seller" url={webhookUrl}>
            Copy this address to the webhook setting of your Udora seller account, so new and cancelled orders arrive at once.
            {view.hasWebhookSecret
              ? " Your signing secret is saved: set the same secret in Udora, or Udora's deliveries will be refused."
              : " If you set a signing secret in Udora, paste the same secret here with Replace token, so Requital can check every delivery."}
          </WebhookUrlCard>

          <div className="rounded-md border border-border p-3 dark:border-white/10">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[13px] font-semibold text-text-primary dark:text-zinc-100" id="udora-writeback-label">
                  Write-back to Udora
                </p>
                <p className="text-xs text-text-secondary dark:text-zinc-300" id="udora-writeback-help">
                  Off: Requital only reads Udora orders and never changes anything in Udora. On: accepting, cancelling, sending out and
                  delivering a Udora order in Requital is sent to Udora, and you can send photos.
                </p>
              </div>
              <Toggle
                checked={view.writeBackEnabled}
                onChange={changeWriteBack}
                disabled={busy !== null}
                label="Write-back to Udora"
                describedBy="udora-writeback-help"
              />
            </div>
          </div>
        </>
      )}

      {view.status !== "disconnected" && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={test} loading={busy === "test"} disabled={busy !== null}>
            Test connection
          </Button>
          {view.status === "connected" && (
            <Button type="button" variant="secondary" size="sm" onClick={sync} loading={busy === "sync"} disabled={busy !== null}>
              <RefreshCw className="size-3.5" />
              Sync now
            </Button>
          )}
          {!replacing && (
            <Button type="button" variant="secondary" size="sm" onClick={() => setReplacing(true)} disabled={busy !== null}>
              Replace token
            </Button>
          )}
          <Button type="button" variant="danger" size="sm" onClick={disconnect} loading={busy === "disconnect"} disabled={busy !== null}>
            <Unplug className="size-3.5" />
            Disconnect
          </Button>
        </div>
      )}

      {guide && <UdoraGuideModal onClose={() => setGuide(false)} />}
    </Card>
  );
}
