"use client";

import CreateButton from "@/components/phone/CreateButton";
import { useTillOn } from "@/lib/useTill";
import { useCallback, useEffect, useState } from "react";
import { Crown, KeyRound, Link2, LogOut, Pencil, Plus, Power, ShieldOff, Trash2 } from "lucide-react";
import {
  deleteStaffUser,
  getShopBasics,
  inviteStaffUser,
  resetStaffPassword,
  resetUserTwoFactor,
  signOutStaffUser,
  switchStaffUser,
  transferOwnership,
} from "@/lib/api";
import { STAFF_ROLE_DESCRIPTIONS, STAFF_ROLE_LABELS, type Outlet, type TeamMember, type UserRole } from "@/lib/types";
import { useAuth } from "@/lib/auth-context";
import { confirmDialog } from "@/lib/dialogs";
import { relativeTime } from "@/lib/format";
import { Table, THead, TBody, TH, TR, TD } from "@/components/ui/Table";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { CardList, CardListItem, CardRowMenu, type CardMenuItem } from "@/components/ui/CardList";
import LoadFailed from "@/components/ui/LoadFailed";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import TeamMemberModal from "./TeamMemberModal";
import HandoverLinkModal, { type HandoverLink } from "./HandoverLinkModal";

const roleName = (m: TeamMember) => (m.isOwner ? "Owner" : STAFF_ROLE_LABELS[m.role]);

function whereText(m: TeamMember, outlets: Outlet[]) {
  if (m.rider && m.role === "rider") {
    const names = m.rider.outletIds.map((id) => outlets.find((o) => o.id === id)?.name).filter(Boolean);
    return names.join(", ") || "No branch";
  }
  return m.outlet?.name ?? "All branches";
}

function StateChip({ m }: { m: TeamMember }) {
  const [text, tone] = m.switchedOff
    ? ["Switched off", "bg-danger-bg text-danger-text dark:bg-red-950/50 dark:text-red-300"]
    : m.invitePending
      ? ["Invited", "bg-warning-bg text-warning-text dark:bg-amber-950/50 dark:text-amber-300"]
      : [null, ""];
  return text ? <span className={`ms-2 inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] max-md:text-xs font-bold ${tone}`}>{text}</span> : null;
}

const lastActive = (m: TeamMember) => (m.lastActiveAt ? relativeTime(m.lastActiveAt) : "Never");

// Everyone with an account, riders included.
export default function TeamSection({
  users,
  outlets,
  loadError,
  onRefresh,
}: {
  users: TeamMember[] | null;
  outlets: Outlet[] | null;
  loadError: boolean;
  onRefresh: () => void;
}) {
  const { user: me } = useAuth();
  const toast = useToast();
  const [ridersOn, setRidersOn] = useState(false);
  const tillOn = useTillOn();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<TeamMember | null>(null);
  const [link, setLink] = useState<HandoverLink | null>(null);
  const [handingTo, setHandingTo] = useState<TeamMember | null>(null);
  const isAdmin = me?.role === "admin";
  const iAmOwner = !!users?.find((u) => u.id === me?.id)?.isOwner;
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getShopBasics()
      .then((s) => setRidersOn(s.riderAccounts))
      .catch(() => undefined);
  }, []);

  const act = useCallback(
    async (fn: () => Promise<unknown>, done: string) => {
      setBusy(true);
      try {
        await fn();
        if (done) toast(done);
        onRefresh();
      } catch (err) {
        toast(err instanceof Error ? err.message : "That did not work. Try again.", "error");
      } finally {
        setBusy(false);
      }
    },
    [onRefresh, toast],
  );

  function menuFor(m: TeamMember): CardMenuItem[] {
    const items: CardMenuItem[] = [];
    const isSelf = m.id === me?.id;
    const icon = "size-3.5";
    if (m.canManage || isSelf) items.push({ label: "Edit", icon: <Pencil className={icon} />, onClick: () => setEditing(m) });
    if (iAmOwner && !isSelf && m.role === "admin" && !m.invitePending && !m.switchedOff)
      items.push({ label: "Make Owner", icon: <Crown className={icon} />, onClick: () => setHandingTo(m) });
    if (!m.canManage) return items;
    if (m.invitePending && !m.switchedOff) {
      items.push({
        label: "New invite link",
        icon: <Link2 className={icon} />,
        onClick: () =>
          void act(async () => {
            const res = await inviteStaffUser(m.id, "link");
            if (res.inviteLink) setLink({ name: m.name, phone: m.phone, url: res.inviteLink, kind: "invite" });
          }, ""),
      });
      if (m.email)
        items.push({
          label: "Email the invite again",
          icon: <Link2 className={icon} />,
          onClick: () => void act(() => inviteStaffUser(m.id, "email"), `Invite sent to ${m.email}`),
        });
    }
    if (!m.invitePending && !m.switchedOff) {
      if (m.email)
        items.push({
          label: "Email a password reset",
          icon: <KeyRound className={icon} />,
          onClick: () => void act(() => resetStaffPassword(m.id, "email"), `Reset link sent to ${m.email}`),
        });
      if (m.role !== "admin")
        items.push({
          label: "Password reset link",
          icon: <KeyRound className={icon} />,
          onClick: () =>
            void act(async () => {
              const res = await resetStaffPassword(m.id, "link");
              if (res.link) setLink({ name: m.name, phone: m.phone, url: res.link, kind: "reset" });
            }, ""),
        });
      if (isAdmin && m.twoFactorOn)
        items.push({
          label: "Reset two-factor",
          icon: <ShieldOff className={icon} />,
          onClick: () =>
            void (async () => {
              if (
                await confirmDialog({
                  message: `Reset two-factor for ${m.name}? They will be signed out everywhere and sign in with their password until they set it up again.`,
                  confirmLabel: "Reset two-factor",
                  destructive: true,
                })
              )
                await act(() => resetUserTwoFactor(m.id), `Two-factor reset for ${m.name}`);
            })(),
        });
      items.push({
        label: "Sign out everywhere",
        icon: <LogOut className={icon} />,
        onClick: () => void act(() => signOutStaffUser(m.id), `${m.name} is signed out everywhere`),
      });
    }
    items.push({
      label: m.switchedOff ? "Switch on" : "Switch off",
      icon: <Power className={icon} />,
      onClick: () =>
        void (async () => {
          if (m.switchedOff) return act(() => switchStaffUser(m.id, true), `${m.name} is switched on`);
          if (
            await confirmDialog({
              message: `Switch off ${m.name}? They are signed out at once and cannot log in until you switch them on again.`,
              confirmLabel: "Switch off",
              destructive: true,
            })
          )
            await act(() => switchStaffUser(m.id, false), `${m.name} is switched off`);
        })(),
    });
    items.push({
      label: "Delete",
      icon: <Trash2 className={icon} />,
      danger: true,
      onClick: () =>
        void (async () => {
          if (
            await confirmDialog({
              message: `Delete ${m.name}'s account? This cannot be undone. To keep their history, switch the account off instead.`,
              confirmLabel: "Delete",
              destructive: true,
            })
          )
            await act(() => deleteStaffUser(m.id), `${m.name} deleted`);
        })(),
    });
    return items;
  }

  const rowMenu = (m: TeamMember) => {
    const items = menuFor(m);
    return items.length && !busy ? <CardRowMenu label={`Actions for ${m.name}`} items={items} /> : null;
  };

  return (
    <section>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-text-primary dark:text-zinc-50">Team</h2>
          <p className="text-sm text-text-muted">Everyone who can log in, what they can do and where.</p>
        </div>
        <CreateButton label="Add a person" onClick={() => setAdding(true)}>
          <Button variant="primary" onClick={() => setAdding(true)} disabled={!outlets?.length}>
            <Plus className="me-1 inline size-4 -mt-0.5" />
            Add a person
          </Button>
        </CreateButton>
      </div>

      {!!users?.length && (
        <CardList>
          {users.map((m) => (
            <CardListItem
              key={m.id}
              onOpen={m.canManage || m.id === me?.id ? () => setEditing(m) : undefined}
              openLabel={`Edit ${m.name}`}
              actions={rowMenu(m)}
            >
              <div className="text-sm font-semibold text-text-primary dark:text-zinc-100">
                {m.name}
                <StateChip m={m} />
              </div>
              <div className="truncate text-xs text-text-muted">{[m.phone, m.email].filter(Boolean).join(" · ")}</div>
              <div className="mt-0.5 text-xs text-text-muted">
                {roleName(m)}
                {m.canDeliver && m.role !== "rider" ? ", also delivers" : ""} · {whereText(m, outlets ?? [])}
              </div>
              <div className="mt-0.5 text-xs text-text-muted">Last active: {lastActive(m)}</div>
            </CardListItem>
          ))}
        </CardList>
      )}

      <Table className={users?.length ? "hidden md:block" : ""}>
        <THead>
          <tr>
            <TH>Name</TH>
            <TH>Logs in with</TH>
            <TH>Can do</TH>
            <TH>Where</TH>
            <TH>Last active</TH>
            <TH></TH>
          </tr>
        </THead>
        <TBody>
          {users === null ? (
            <tr>
              <td colSpan={6}>{loadError ? <LoadFailed what="your team" onRetry={onRefresh} /> : <TableSkeleton rows={3} cols={6} />}</td>
            </tr>
          ) : (
            users.map((m) => (
              <TR key={m.id}>
                <TD>
                  {m.name}
                  <StateChip m={m} />
                </TD>
                <TD className="text-text-muted">
                  {m.phone && <div dir="ltr" className="text-start">{m.phone}</div>}
                  {m.email && <div>{m.email}</div>}
                </TD>
                <TD className="text-text-muted">
                  {roleName(m)}
                  {m.canDeliver && m.role !== "rider" ? ", also delivers" : ""}
                </TD>
                <TD className="text-text-muted">{whereText(m, outlets ?? [])}</TD>
                <TD className="text-text-muted">{lastActive(m)}</TD>
                <TD>
                  <div className="flex justify-end">{rowMenu(m)}</div>
                </TD>
              </TR>
            ))
          )}
        </TBody>
      </Table>

      <details className="mt-4 rounded-2xl border border-border p-4 dark:border-white/10">
        <summary className="cursor-pointer text-sm font-semibold">What each account can do</summary>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <dt className="text-sm font-semibold">Owner</dt>
            <dd className="text-xs leading-relaxed text-text-muted">
              An admin nobody else can remove or change. One per shop. Only the Owner can hand it to another admin.
            </dd>
          </div>
          {(["admin", "manager", "branch", "order_manager", "cashier", "waiter", "kitchen", "viewer", "rider"] as UserRole[])
            .filter((r) => (r !== "rider" || ridersOn) && (!["waiter", "kitchen"].includes(r) || tillOn))
            .map((r) => (
              <div key={r}>
                <dt className="text-sm font-semibold">{STAFF_ROLE_LABELS[r]}</dt>
                <dd className="text-xs leading-relaxed text-text-muted">{STAFF_ROLE_DESCRIPTIONS[r]}</dd>
              </div>
            ))}
        </dl>
      </details>

      {(adding || editing) && outlets && (
        <TeamMemberModal
          key={editing?.id ?? "new"}
          member={editing}
          outlets={outlets}
          viewerIsAdmin={isAdmin}
          isSelf={editing?.id === me?.id}
          ridersOn={ridersOn}
          tillOn={tillOn}
          onClose={() => {
            setAdding(false);
            setEditing(null);
          }}
          onSaved={onRefresh}
          onLink={setLink}
        />
      )}
      {link && <HandoverLinkModal link={link} onClose={() => setLink(null)} />}
      {handingTo && <TransferModal member={handingTo} onClose={() => setHandingTo(null)} onDone={onRefresh} />}
    </section>
  );
}

function TransferModal({ member, onClose, onDone }: { member: TeamMember; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await transferOwnership(member.id, password);
      toast(`${member.name} is now the Owner`);
      onDone();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not hand over");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      size="sm"
      title={`Make ${member.name} the Owner`}
      footer={(requestClose) => (
        <>
          <Button type="button" variant="secondary" onClick={requestClose}>
            Cancel
          </Button>
          <Button type="submit" form="transfer-owner" variant="danger" loading={saving} disabled={saving || !password}>
            Hand over
          </Button>
        </>
      )}
    >
      <form id="transfer-owner" onSubmit={submit} className="space-y-4">
        <p className="text-sm text-text-secondary dark:text-zinc-300">
          You stay an admin, but {member.name} can then change or remove your account. Only they can hand it back.
        </p>
        <Input
          label="Your password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={error ?? undefined}
          required
        />
      </form>
    </Modal>
  );
}
