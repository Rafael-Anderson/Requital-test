"use client";

import { useEffect, useState } from "react";
import { CircleHelp, Eye, Link2, PlugZap, RefreshCw, Unplug } from "lucide-react";
import {
  addUdoraConnection,
  ApiError,
  disconnectUdora,
  getUdora,
  linkUdoraShop,
  listOutlets,
  listUdoraShops,
  replaceUdoraCredentials,
  syncUdoraLink,
  testUdora,
  udoraWebhookUrl,
  unlinkUdoraShop,
  updateUdoraLink,
} from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { confirmDialog } from "@/lib/dialogs";
import type { Outlet, UdoraConnection, UdoraLink, UdoraShopChoice, UdoraView } from "@/lib/types";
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
import UdoraPreviewModal from "@/components/udora/UdoraPreviewModal";

const PASTE_HINT = "Paste from your Udora seller account.";

const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

// Token + optional secret + outlet: used to add a connection and to replace a
// connection's token. The values are cleared after saving and never shown again.
function CredentialsForm({
  outlets,
  withOutlet,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  outlets: Outlet[];
  withOutlet: boolean;
  submitLabel: string;
  onSubmit: (v: { apiToken: string; webhookSecret?: string; outletId?: number }) => Promise<void>;
  onCancel?: () => void;
}) {
  const [apiToken, setApiToken] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [outletId, setOutletId] = useState("");
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    if (!apiToken.trim()) {
      setFieldErrors({ apiToken: "Paste your Udora API token." });
      return;
    }
    setBusy(true);
    try {
      await onSubmit({
        apiToken,
        ...(webhookSecret.trim() ? { webhookSecret } : {}),
        ...(withOutlet && outletId ? { outletId: Number(outletId) } : {}),
      });
      setApiToken("");
      setWebhookSecret("");
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors) setFieldErrors(err.fieldErrors);
      setError(errorText(err, "Could not save"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3" data-testid="udora-connect-form" autoComplete="off">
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
      {withOutlet && outlets.length > 1 && (
        <Select label="Branch for Udora orders" value={outletId} onChange={(e) => setOutletId(e.target.value)}>
          <option value="">First branch</option>
          {outlets.map((o) => (
            <option key={o.id} value={String(o.id)}>
              {o.name}
            </option>
          ))}
        </Select>
      )}
      {error && <InlineErrorMessage>{error}</InlineErrorMessage>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" loading={busy} disabled={busy}>
          <PlugZap className="size-3.5" />
          {submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

// "Link another shop": the Udora shops this connection's token sees.
function LinkShopForm({
  connectionId,
  outlets,
  onLinked,
  onCancel,
}: {
  connectionId: number;
  outlets: Outlet[];
  onLinked: (v: UdoraView) => void;
  onCancel: () => void;
}) {
  const [shops, setShops] = useState<UdoraShopChoice[] | null>(null);
  const [picked, setPicked] = useState("");
  const [outletId, setOutletId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    listUdoraShops(connectionId)
      .then((s) => live && setShops(s))
      .catch((err) => live && setError(errorText(err, "Could not load your Udora shops")));
    return () => {
      live = false;
    };
  }, [connectionId]);

  const free = (shops ?? []).filter((s) => !s.linkedHere && !s.linkedElsewhere);

  async function link() {
    if (!picked) return;
    setBusy(true);
    setError(null);
    try {
      onLinked(
        await linkUdoraShop(connectionId, {
          udoraShopId: Number(picked),
          ...(outletId ? { outletId: Number(outletId) } : {}),
          ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
        }),
      );
    } catch (err) {
      setError(errorText(err, "Could not link the Udora shop"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-md border border-border p-3 dark:border-white/10" data-testid="udora-link-form">
      {shops === null && !error && <p className="text-[13px] text-text-muted">Asking Udora which shops this token sees...</p>}
      {shops !== null && (
        <>
          <Select label="Udora shop" value={picked} onChange={(e) => setPicked(e.target.value)}>
            <option value="">{free.length ? "Choose a shop" : "No other shop to link"}</option>
            {shops.map((s) => (
              <option key={s.shopId} value={String(s.shopId)} disabled={s.linkedHere || s.linkedElsewhere}>
                {s.name}
                {s.currency ? ` (${s.currency})` : ""}
                {s.linkedHere ? ", already linked" : s.linkedElsewhere ? ", linked to another Requital account" : ""}
              </option>
            ))}
          </Select>
          {outlets.length > 1 && (
            <Select label="Branch for its orders" value={outletId} onChange={(e) => setOutletId(e.target.value)}>
              <option value="">First branch</option>
              {outlets.map((o) => (
                <option key={o.id} value={String(o.id)}>
                  {o.name}
                </option>
              ))}
            </Select>
          )}
          <Input
            label="Display name (optional)"
            value={displayName}
            maxLength={100}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Shown on orders as Udora · <name>"
          />
        </>
      )}
      {error && <InlineErrorMessage>{error}</InlineErrorMessage>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="primary" onClick={link} loading={busy} disabled={busy || !picked}>
          Link this shop
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function LinkRow({
  link,
  outlets,
  rejected,
  onView,
}: {
  link: UdoraLink;
  outlets: Outlet[];
  rejected: boolean;
  onView: (v: UdoraView) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(link.displayName ?? "");
  const [busy, setBusy] = useState<null | "name" | "outlet" | "writeback" | "sync" | "unlink">(null);
  const [preview, setPreview] = useState(false);
  const nameChanged = (name.trim() || null) !== (link.displayName ?? null);

  async function save(kind: "name" | "outlet" | "writeback", input: Parameters<typeof updateUdoraLink>[1], ok: string) {
    setBusy(kind);
    try {
      onView(await updateUdoraLink(link.id, input));
      toast(ok);
    } catch (err) {
      toast(errorText(err, "Could not save"), "error");
    } finally {
      setBusy(null);
    }
  }

  async function changeWriteBack(on: boolean) {
    if (on) {
      const ok = await confirmDialog({
        title: `Turn on write-back for ${link.name}?`,
        message:
          "Requital will tell Udora when you accept, cancel, send out or deliver this shop's Udora orders, and can send photos. Cancelling one of its orders in Requital will then refuse it in Udora, with the reason you choose. Do this only once you work this shop's Udora orders in Requital instead of in your Udora account.",
        confirmLabel: "Turn on",
      });
      if (!ok) return;
    }
    await save("writeback", { writeBackEnabled: on }, on ? "Write-back is on" : "Write-back is off");
  }

  async function sync() {
    setBusy("sync");
    try {
      toast((await syncUdoraLink(link.id)).message);
    } catch (err) {
      toast(errorText(err, "Could not start the sync"), "error");
    } finally {
      setBusy(null);
    }
  }

  async function unlink() {
    const ok = await confirmDialog({
      title: `Unlink ${link.name}?`,
      message:
        "New orders from this Udora shop stop arriving and queued updates to Udora are not sent. Orders already imported stay.",
      confirmLabel: "Unlink",
      destructive: true,
    });
    if (!ok) return;
    setBusy("unlink");
    try {
      onView(await unlinkUdoraShop(link.id));
      toast("Udora shop unlinked");
    } catch (err) {
      toast(errorText(err, "Could not unlink"), "error");
      setBusy(null);
    }
  }

  const helpId = `udora-wb-help-${link.id}`;
  return (
    <li className="space-y-3 rounded-md border border-border p-3 dark:border-white/10" data-testid="udora-link-row">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-text-primary dark:text-zinc-100" title={link.name}>
            {link.name}
          </p>
          <p className="text-xs text-text-muted">
            Udora shop {link.udoraShopId}
            {link.currency ? `, ${link.currency}` : ""}, last sync {link.lastSyncAt ? relativeTime(link.lastSyncAt) : "not yet"}
            {link.lastAttemptAt && link.lastAttemptAt !== link.lastSyncAt ? `, last attempt ${relativeTime(link.lastAttemptAt)}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={sync} loading={busy === "sync"} disabled={busy !== null || rejected}>
            <RefreshCw className="size-3.5" />
            Sync now
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => setPreview(true)} disabled={busy !== null || rejected}>
            <Eye className="size-3.5" />
            Preview
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={unlink} loading={busy === "unlink"} disabled={busy !== null}>
            Unlink
          </Button>
        </div>
      </div>
      {link.lastError && (
        <p className={`rounded-md px-3 py-1.5 text-[13px] ${CHIP.warning}`} data-testid="udora-link-error">
          {link.lastError}
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex items-end gap-2">
          <Input
            label="Display name"
            value={name}
            maxLength={100}
            placeholder={link.udoraShopName ?? `Udora shop ${link.udoraShopId}`}
            onChange={(e) => setName(e.target.value)}
            wrapperClassName="flex-1"
          />
          {nameChanged && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => save("name", { displayName: name.trim() || null }, "Name saved")}
              loading={busy === "name"}
              disabled={busy !== null}
            >
              Save
            </Button>
          )}
        </div>
        <Select
          label="Branch"
          value={String(link.outletId)}
          disabled={busy !== null || outlets.length < 2}
          onChange={(e) => save("outlet", { outletId: Number(e.target.value) }, "Branch saved for new orders")}
        >
          {outlets.length === 0 && <option value={String(link.outletId)}>{link.outletName ?? "Branch"}</option>}
          {outlets.map((o) => (
            <option key={o.id} value={String(o.id)}>
              {o.name}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[13px] font-semibold text-text-primary dark:text-zinc-100">Write-back to Udora</p>
          <p className="text-xs text-text-secondary dark:text-zinc-300" id={helpId}>
            {link.writeBackEnabled
              ? "On: accepting, cancelling, sending out and delivering this shop's orders in Requital is sent to Udora."
              : "Off (read-only): orders are accepted and worked in Udora; Requital imports them and follows their status, and never changes anything in Udora."}
          </p>
        </div>
        <Toggle
          checked={link.writeBackEnabled}
          onChange={changeWriteBack}
          disabled={busy !== null}
          label={`Write-back to Udora for ${link.name}`}
          describedBy={helpId}
        />
      </div>
      {preview && <UdoraPreviewModal linkId={link.id} shopName={link.name} onClose={() => setPreview(false)} />}
    </li>
  );
}

function ConnectionBlock({
  connection,
  index,
  outlets,
  onView,
  autoLink,
}: {
  connection: UdoraConnection;
  index: number;
  outlets: Outlet[];
  onView: (v: UdoraView) => void;
  autoLink: boolean;
}) {
  const toast = useToast();
  const [linking, setLinking] = useState(autoLink);
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState<null | "test" | "disconnect">(null);
  const rejected = connection.credentialStatus === "rejected";
  const webhookUrl = connection.webhookPath ? udoraWebhookUrl(connection.webhookPath) : null;
  const pill = rejected
    ? { label: "Token refused", tone: "danger" as const }
    : connection.throttledUntil
      ? { label: "Waiting (Udora rate limit)", tone: "warning" as const }
      : { label: "Connected", tone: "accent" as const };

  async function test() {
    setBusy("test");
    try {
      const r = await testUdora(connection.id);
      toast(r.message, r.ok ? "success" : "error");
      onView(await getUdora());
    } catch (err) {
      toast(errorText(err, "Could not test the connection"), "error");
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    const ok = await confirmDialog({
      title: "Disconnect this Udora connection?",
      message:
        "Its shops are unlinked, new Udora orders from them stop arriving and the saved token and secret are deleted. Orders already imported stay. Remove the webhook address in your Udora account too.",
      confirmLabel: "Disconnect",
      destructive: true,
    });
    if (!ok) return;
    setBusy("disconnect");
    try {
      onView(await disconnectUdora(connection.id));
      toast("Udora connection disconnected");
    } catch (err) {
      toast(errorText(err, "Could not disconnect"), "error");
      setBusy(null);
    }
  }

  return (
    <section className="space-y-3 rounded-lg border border-border p-3 dark:border-white/10" data-testid="udora-connection">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h4 className="text-sm font-bold text-text-primary dark:text-zinc-50">Connection {index + 1}</h4>
          <span className={`rounded-full px-2 py-0.5 text-[11px] max-md:text-xs font-bold ${CHIP[pill.tone]}`} data-testid="udora-connection-status">
            {pill.label}
          </span>
        </div>
        <span className="text-xs text-text-muted" data-testid="udora-connection-activity">
          Last sync {connection.lastSyncAt ? relativeTime(connection.lastSyncAt) : "not yet"}, last webhook{" "}
          {connection.lastWebhookAt ? relativeTime(connection.lastWebhookAt) : "none yet"}
        </span>
      </div>
      {/* The connection's own problem line. It is cleared as soon as any of its shops
          syncs, so what shows here is current, never a leftover. */}
      {connection.lastError && !rejected && (
        <p className={`rounded-md px-3 py-2 text-[13px] ${CHIP.warning}`} data-testid="udora-connection-error">
          {connection.lastError}
        </p>
      )}
      {rejected && (
        <div role="alert" className={`rounded-md px-3 py-2 text-[13px] ${CHIP.danger}`} data-testid="udora-rejected">
          Udora refused this token, so Requital stopped calling Udora for it. Create a new token in your Udora account and use
          Replace token, or press Test connection once the token works again.
        </div>
      )}
      {connection.links.length === 0 && !linking && (
        <p className="text-[13px] text-text-secondary dark:text-zinc-300">No Udora shop is linked on this connection yet.</p>
      )}
      <ul className="space-y-2">
        {connection.links.map((l) => (
          <LinkRow key={l.id} link={l} outlets={outlets} rejected={rejected} onView={onView} />
        ))}
      </ul>
      {linking && (
        <LinkShopForm
          connectionId={connection.id}
          outlets={outlets}
          onLinked={(v) => {
            onView(v);
            setLinking(false);
            toast("Udora shop linked");
          }}
          onCancel={() => setLinking(false)}
        />
      )}
      {replacing && (
        <CredentialsForm
          outlets={outlets}
          withOutlet={false}
          submitLabel="Save new token"
          onCancel={() => setReplacing(false)}
          onSubmit={async (v) => {
            onView(await replaceUdoraCredentials(connection.id, v));
            setReplacing(false);
            toast("Token replaced. Write-back is off for its shops until you turn it on again.");
          }}
        />
      )}
      <WebhookUrlCard provider="Udora seller" url={webhookUrl}>
        Copy this address to the webhook setting of the Udora account this token belongs to, so new and cancelled orders arrive at
        once. One address per Udora account: every linked shop of this connection uses it.
        {connection.hasWebhookSecret
          ? " A signing secret is saved: set the same secret in Udora, or its deliveries will be refused."
          : " If you set a signing secret in Udora, paste the same secret here with Replace token."}
      </WebhookUrlCard>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={test} loading={busy === "test"} disabled={busy !== null}>
          Test connection
        </Button>
        {!linking && (
          <Button type="button" variant="secondary" size="sm" onClick={() => setLinking(true)} disabled={busy !== null || rejected}>
            <Link2 className="size-3.5" />
            Link another shop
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
    </section>
  );
}

// Integrations > Sales channels: the merchant's Udora (Flowwow) seller accounts.
// The page renders this only when the platform turned Udora on for the shop.
export default function UdoraCard({ initial }: { initial: UdoraView }) {
  const toast = useToast();
  const [view, setView] = useState(initial);
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [adding, setAdding] = useState(initial.connections.length === 0);
  const [guide, setGuide] = useState(false);
  const [justAdded, setJustAdded] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    listOutlets()
      .then((o) => live && setOutlets(o))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const linked = view.connections.reduce((n, c) => n + c.links.length, 0);

  return (
    <Card className="space-y-4" data-testid="udora-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50">Udora</h3>
          <span className={`rounded-full px-2 py-0.5 text-[11px] max-md:text-xs font-bold ${CHIP[linked ? "accent" : "neutral"]}`} data-testid="udora-status">
            {linked ? `${linked} shop${linked === 1 ? "" : "s"} linked` : "Not connected"}
          </span>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={() => setGuide(true)}>
          <CircleHelp className="size-3.5" />
          How to connect
        </Button>
      </div>
      <p className="text-[13px] text-text-secondary dark:text-zinc-300">
        Receive your Udora (Flowwow) orders in Requital, next to your other orders. Each connection is one Udora API token; link one
        or more of the Udora shops it sees, each to a branch.
      </p>
      {view.connections.map((c, i) => (
        <ConnectionBlock
          key={c.id}
          connection={c}
          index={i}
          outlets={outlets}
          onView={setView}
          autoLink={justAdded === c.id && c.links.length === 0}
        />
      ))}
      {adding ? (
        <div className="space-y-2">
          <h4 className="text-sm font-semibold text-text-primary dark:text-zinc-100">
            {view.connections.length ? "Add a connection (another Udora token)" : "Connect Udora"}
          </h4>
          <CredentialsForm
            outlets={outlets}
            withOutlet
            submitLabel="Connect"
            onCancel={view.connections.length ? () => setAdding(false) : undefined}
            onSubmit={async (v) => {
              const r = await addUdoraConnection(v);
              const next = await getUdora();
              setView(next);
              setAdding(false);
              setJustAdded(r.connectionId);
              const linkedNow = next.connections.find((c) => c.id === r.connectionId)?.links.length ?? 0;
              toast(linkedNow ? "Udora connected" : "Connected. Choose which Udora shops to link.");
            }}
          />
        </div>
      ) : (
        <Button type="button" variant="secondary" onClick={() => setAdding(true)}>
          Add connection
        </Button>
      )}
      {guide && <UdoraGuideModal onClose={() => setGuide(false)} />}
    </Card>
  );
}
