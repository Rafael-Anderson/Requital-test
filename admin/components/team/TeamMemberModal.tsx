"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createBranchUser, getRegions, listDeliveryZones, listDrivers, updateStaffUser } from "@/lib/api";
import {
  STAFF_ROLE_DESCRIPTIONS,
  STAFF_ROLE_LABELS,
  type DeliveryZone,
  type Driver,
  type Outlet,
  type RegionsResponse,
  type TeamMember,
  type UserRole,
} from "@/lib/types";
import Button from "@/components/ui/Button";
import Combobox from "@/components/ui/Combobox";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import MultiCombobox from "@/components/ui/MultiCombobox";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Toggle from "@/components/ui/Toggle";
import { useToast } from "@/components/ui/Toast";

const ORDER: UserRole[] = ["cashier", "waiter", "kitchen", "rider", "branch", "order_manager", "viewer", "manager", "admin"];
// Only an admin may give these.
const ADMIN_ONLY: UserRole[] = ["manager", "admin"];
const ONE_BRANCH: UserRole[] = ["branch", "cashier", "waiter", "kitchen"];
const PHONE_ONLY: UserRole[] = ["rider", "cashier", "waiter", "kitchen"];
// They work at the point of sale only.
const TILL_ONLY: UserRole[] = ["waiter", "kitchen"];

const ids = (list: string[]) => list.map(Number);

// Add or edit one person: who they are, what they may do, where they work and,
// for anyone who delivers, which branches and areas.
export default function TeamMemberModal({
  member,
  outlets,
  viewerIsAdmin,
  isSelf,
  ridersOn,
  tillOn,
  onClose,
  onSaved,
  onLink,
}: {
  member: TeamMember | null;
  outlets: Outlet[];
  viewerIsAdmin: boolean;
  isSelf: boolean;
  ridersOn: boolean;
  tillOn: boolean;
  onClose: () => void;
  onSaved: () => void;
  // A single-use link the shop hands over itself.
  onLink: (link: { name: string; phone: string | null; url: string; kind: "invite" | "reset" }) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(member?.name ?? "");
  const [email, setEmail] = useState(member?.email ?? "");
  const [phone, setPhone] = useState(member?.phone ?? "");
  const [role, setRole] = useState<UserRole>(member?.role ?? "cashier");
  const [outletId, setOutletId] = useState(String(member?.outletId ?? outlets[0]?.id ?? ""));
  const [canDeliver, setCanDeliver] = useState(!!member && member.role !== "rider" && member.canDeliver);
  const [branches, setBranches] = useState<string[]>(
    member?.rider?.outletIds.map(String) ?? (outlets.length === 1 ? [String(outlets[0].id)] : []),
  );
  const [areas, setAreas] = useState<string[]>([
    ...(member?.rider?.regionIds.map((id) => `r${id}`) ?? []),
    ...(member?.rider?.zoneIds.map((id) => `z${id}`) ?? []),
  ]);
  const [driverId, setDriverId] = useState("");
  const [delivery, setDelivery] = useState<"email" | "link">("link");
  const [regions, setRegions] = useState<RegionsResponse | null>(null);
  const [zones, setZones] = useState<DeliveryZone[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const roles = ORDER.filter(
    (r) => (viewerIsAdmin || !ADMIN_ONLY.includes(r)) && (r !== "rider" || ridersOn || member?.role === "rider") && (!TILL_ONLY.includes(r) || tillOn || member?.role === r),
  );
  const delivers = role === "rider" || canDeliver;
  const needsBranch = ONE_BRANCH.includes(role);
  const emailRequired = !PHONE_ONLY.includes(role);
  const emailLocked = !!member?.email && !member.invitePending;
  const hasEmail = email.trim().length > 0;
  const sendBy = hasEmail ? delivery : "link";

  useEffect(() => {
    if (!delivers) return;
    let live = true;
    getRegions()
      .then((r) => live && setRegions(r))
      .catch(() => undefined);
    Promise.all(outlets.map((o) => listDeliveryZones(o.id).catch(() => [])))
      .then((all) => live && setZones(all.flat().filter((z) => z.isActive)))
      .catch(() => undefined);
    if (!member)
      listDrivers({ active: true })
        .then((d) => live && setDrivers(d.filter((x) => !x.userId)))
        .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [delivers, member, outlets]);

  const areaOptions = useMemo(() => {
    const outletName = new Map(outlets.map((o) => [o.id, o.name]));
    return [
      ...(regions?.regions ?? []).map((r) => ({ value: `r${r.id}`, label: r.nameEn })),
      ...zones
        .filter((z) => branches.length === 0 || branches.includes(String(z.outletId)))
        .map((z) => ({ value: `z${z.id}`, label: `${z.name} (zone, ${outletName.get(z.outletId) ?? "branch"})` })),
    ];
  }, [regions, zones, outlets, branches]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!hasEmail && emailRequired) return setError("An email is needed for this account.");
    if (delivers && !phone.trim()) return setError("A phone number is needed for a rider.");
    if (!hasEmail && !phone.trim()) return setError("Add a phone number or an email to log in with.");
    if (delivers && branches.length === 0) return setError("Choose at least one branch to deliver from.");
    const shown = new Set(areaOptions.map((a) => a.value));
    // An area that belongs to a branch no longer chosen is dropped with it.
    const kept = areas.filter((a) => shown.has(a) || areaOptions.length === 0);
    const rider = delivers
      ? {
          outletIds: ids(branches),
          regionIds: kept.filter((a) => a[0] === "r").map((a) => Number(a.slice(1))),
          zoneIds: kept.filter((a) => a[0] === "z").map((a) => Number(a.slice(1))),
        }
      : {};
    setSaving(true);
    try {
      if (member) {
        await updateStaffUser(member.id, {
          name: name.trim(),
          ...(phone.trim() !== (member.phone ?? "") ? { phone: phone.trim() || null } : {}),
          ...(isSelf
            ? {}
            : {
                role,
                ...(needsBranch ? { outletId: Number(outletId) } : {}),
                ...(!emailLocked && hasEmail && email.trim() !== member.email ? { email: email.trim() } : {}),
              }),
          ...(role === "rider" ? {} : { canDeliver }),
          ...rider,
        });
        toast(`${name.trim()} saved`);
      } else {
        const result = await createBranchUser({
          name: name.trim(),
          role,
          ...(hasEmail ? { email: email.trim() } : {}),
          ...(phone.trim() ? { phone: phone.trim() } : {}),
          ...(needsBranch ? { outletId: Number(outletId) } : {}),
          ...(role !== "rider" && canDeliver ? { canDeliver } : {}),
          ...(delivers && driverId ? { driverId: Number(driverId) } : {}),
          ...rider,
          delivery: sendBy,
        });
        if (result.inviteLink) onLink({ name: name.trim(), phone: result.phone ?? null, url: result.inviteLink, kind: "invite" });
        else toast(`Invite sent to ${email.trim()}`);
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save this account");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      size="sm"
      tall={delivers}
      title={member ? `Edit ${member.name}` : "Add a person"}
      footer={(requestClose) => (
        <>
          <Button type="button" variant="secondary" onClick={requestClose}>
            Cancel
          </Button>
          <Button type="submit" form="team-member-form" variant="primary" loading={saving} disabled={saving}>
            {member ? "Save" : sendBy === "email" ? "Send invite" : "Create invite link"}
          </Button>
        </>
      )}
    >
      <form id="team-member-form" onSubmit={submit} className="space-y-4">
        <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
        <Input
          label={delivers ? "Phone" : "Phone (optional)"}
          type="tel"
          autoComplete="off"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="050 123 4567"
        />
        {!isSelf && (
          <div>
            <Input
              label={emailRequired ? "Email" : "Email (optional)"}
              type="email"
              autoComplete="off"
              value={email}
              disabled={emailLocked}
              onChange={(e) => setEmail(e.target.value)}
            />
            <p className="mt-1.5 text-xs text-text-muted">
              {emailLocked ? "They already log in with this email, so it cannot be changed." : "They can log in with the phone or the email."}
            </p>
          </div>
        )}

        {!isSelf && (
          <div>
            <Combobox
              label="What they do"
              ariaLabel="What they do"
              value={role}
              onChange={(v) => {
                setRole(v as UserRole);
                if (v === "rider" || TILL_ONLY.includes(v as UserRole)) setCanDeliver(false);
              }}
              options={roles.map((r) => ({ value: r, label: STAFF_ROLE_LABELS[r] }))}
            />
            <p className="mt-1.5 text-xs leading-relaxed text-text-muted">{STAFF_ROLE_DESCRIPTIONS[role]}</p>
          </div>
        )}
        {needsBranch && !isSelf && (
          <Combobox
            label="Branch"
            ariaLabel="Branch"
            value={outletId}
            onChange={setOutletId}
            options={outlets.map((o) => ({ value: String(o.id), label: o.name }))}
          />
        )}

        {role !== "rider" && !TILL_ONLY.includes(role) && (ridersOn || canDeliver) && (
          <div className="flex items-start justify-between gap-4 rounded-xl border border-border p-3.5 dark:border-white/10">
            <div>
              <p className="text-sm font-semibold">Can also deliver</p>
              <p className="mt-0.5 text-xs text-text-muted">Keeps their normal screens and gets a My deliveries switch.</p>
            </div>
            <Toggle checked={canDeliver} onChange={setCanDeliver} label="Can also deliver" />
          </div>
        )}

        {delivers && (
          <>
            {!member && drivers.length > 0 && (
              <div>
                <Combobox
                  label="Already one of your drivers?"
                  ariaLabel="Already one of your drivers?"
                  value={driverId}
                  onChange={(v) => {
                    setDriverId(v);
                    const d = drivers.find((x) => String(x.id) === v);
                    if (!d) return;
                    if (!name.trim()) setName(d.name);
                    if (!phone.trim()) setPhone(d.phone);
                    if (branches.length === 0) setBranches([String(d.outletId)]);
                  }}
                  options={[{ value: "", label: "No, a new rider" }, ...drivers.map((d) => ({ value: String(d.id), label: `${d.name} (${d.phone})` }))]}
                />
                <p className="mt-1.5 text-xs text-text-muted">Their past runs, photos and cash stay with them.</p>
              </div>
            )}
            <MultiCombobox
              label="Branches they deliver from"
              value={branches}
              onChange={setBranches}
              options={outlets.map((o) => ({ value: String(o.id), label: o.name }))}
              placeholder="Choose branches"
            />
            <div>
              <MultiCombobox
                label="Areas they cover"
                value={areas}
                onChange={setAreas}
                options={areaOptions}
                placeholder="Every area"
              />
              <p className="mt-1.5 text-xs text-text-muted">Leave empty for every area.</p>
            </div>
          </>
        )}

        {!member && hasEmail && (
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-text-secondary dark:text-zinc-400">How to send the invite</p>
            <SegmentedToggle
              value={delivery}
              onChange={setDelivery}
              options={[
                { value: "link", label: "Link for WhatsApp" },
                { value: "email", label: "By email" },
              ]}
            />
          </div>
        )}
        {error && (
          <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger-text dark:bg-red-950/40 dark:text-red-300">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
