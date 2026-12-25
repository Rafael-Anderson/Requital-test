"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useShop } from "@/lib/shop-context";
import { useAuth } from "@/lib/auth";
import { useCart } from "@/lib/cart";
import { deleteMyRecipient, getLastGiftOrder, listMyRecipients, requestEmailVerification, saveMyRecipient } from "@/lib/api";
import { orderAgainLines, rememberGiftFor } from "@/lib/gift";
import type { MyRecipients, SavedRecipient, SaveRecipientInput } from "@/lib/types";
import { BUTTON_PRIMARY_CLASS, BUTTON_OUTLINE_CLASS } from "@/lib/form-styles";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import RecipientForm, { dayOfMonth } from "@/components/RecipientForm";

const SMALL = `h-9 max-md:h-11 px-3 rounded-lg text-sm cursor-pointer disabled:opacity-50 ${BUTTON_OUTLINE_CLASS}`;

// Why a reminder that was asked for cannot be sent yet: they only go to a
// confirmed address.
function EmailNeeded({ shopSlug, email }: { shopSlug: string; email: string | null }) {
  const [state, setState] = useState<"idle" | "sent" | "failed">("idle");
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 text-amber-950 p-4 mb-4 text-sm space-y-2" data-testid="email-needed">
      {!email ? (
        <p>Reminders come by email. Add your email address in your account to get them.</p>
      ) : state === "sent" ? (
        <p role="status">Check your inbox and open the link to confirm your email.</p>
      ) : (
        <>
          <p>Confirm your email so we can send your reminders to {email}.</p>
          <button
            type="button"
            onClick={() =>
              requestEmailVerification(shopSlug).then(
                () => setState("sent"),
                () => setState("failed"),
              )
            }
            className={SMALL}
          >
            Send me the link
          </button>
          {state === "failed" && <p role="alert">Could not send the link. Try again in a minute.</p>}
        </>
      )}
    </div>
  );
}

function Recipients() {
  const router = useRouter();
  const forId = Number(useSearchParams().get("gift")) || null;
  const { shopSlug, shopBasePath, shop, autoDiscounts = [] } = useShop();
  const { customer, loading: authLoading } = useAuth();
  const { addItem } = useCart();
  const [data, setData] = useState<MyRecipients | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Part of the last order cannot be bought now; the rest is in the cart.
  const [partial, setPartial] = useState(false);
  const [editing, setEditing] = useState<SavedRecipient | "new" | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (authLoading || customer) return;
    const back = `/account/recipients${forId ? `?gift=${forId}` : ""}`;
    router.replace(`${shopBasePath}/account/login?next=${encodeURIComponent(back)}`);
  }, [authLoading, customer, shopBasePath, router, forId]);

  const load = () =>
    listMyRecipients(shopSlug)
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load the people you saved"));

  useEffect(() => {
    if (customer) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopSlug, customer]);

  async function save(form: SaveRecipientInput) {
    await saveMyRecipient(shopSlug, editing === "new" || editing === null ? null : editing.id, form);
    setEditing(null);
    await load();
  }

  async function run(what: () => Promise<unknown>, failed: string) {
    setBusy(true);
    setError(null);
    try {
      await what();
    } catch (err) {
      setError(err instanceof Error ? err.message : failed);
    } finally {
      setBusy(false);
    }
  }

  const remove = (id: number) =>
    run(async () => {
      await deleteMyRecipient(shopSlug, id);
      setDeleting(null);
      await load();
    }, "Could not delete this person");

  function chooseGift(id: number) {
    rememberGiftFor(shopSlug, id);
    router.push(shopBasePath || "/");
  }

  const orderAgain = (person: SavedRecipient) =>
    run(async () => {
      const last = await getLastGiftOrder(shopSlug, person.id);
      const { lines, missing } = orderAgainLines(last, autoDiscounts);
      rememberGiftFor(shopSlug, person.id);
      if (lines.length === 0) {
        setError(`What you sent ${person.name} last time is not available now. Choose something new.`);
        return;
      }
      for (const l of lines) addItem(l.item, l.quantity, last.outletId);
      if (missing > 0) setPartial(true);
      else router.push(`${shopBasePath}/cart`);
    }, "Could not open the last order");

  if (authLoading || !customer) return <p className="text-zinc-500">Loading…</p>;

  const canEdit = shop?.giftOptions === true;
  const editedId = editing === null || editing === "new" ? null : editing.id;
  const people = [...(data?.recipients ?? [])].sort((a, b) => Number(b.id === forId) - Number(a.id === forId));
  const wantsReminders = !!data?.reminders && people.some((p) => p.occasions.some((o) => o.remind));

  return (
    <StorefrontPageShell variant="medium">
      <Link href={`${shopBasePath}/account`} className="tap text-sm text-zinc-500 hover:text-accent-text mb-3 inline-block">
        ← Back to account
      </Link>
      <div className="flex items-center justify-between gap-3 mb-1">
        <h1 className="text-2xl font-semibold">People you send gifts to</h1>
        {canEdit && editing === null && (
          <button type="button" onClick={() => setEditing("new")} className={`${SMALL} shrink-0`}>
            Add someone
          </button>
        )}
      </div>
      <p className="text-sm text-zinc-600 mb-4">Only for your own orders here. We never write to them.</p>

      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error}</p>}
      {partial && (
        <p role="status" className="text-sm rounded-lg border border-black/10 p-4 mb-4">
          Some of last time&apos;s items are not available now. The rest are in your{" "}
          <Link href={`${shopBasePath}/cart`} className="underline text-accent-text">cart</Link>.
        </p>
      )}
      {wantsReminders && !customer.emailVerified && <EmailNeeded shopSlug={shopSlug} email={customer.email} />}

      {editing !== null && (
        <RecipientForm
          key={editing === "new" ? "new" : editing.id}
          shopSlug={shopSlug}
          person={editing === "new" ? null : editing}
          reminders={data?.reminders ?? null}
          onSave={save}
          onCancel={() => setEditing(null)}
        />
      )}

      {data === null && !error && <p className="text-zinc-500">Loading…</p>}
      {data !== null && people.length === 0 && editing === null && (
        <p className="text-zinc-600">Nobody saved yet. Add someone here, or tick &quot;Save this person&quot; when you order a gift.</p>
      )}

      <ul className="space-y-3">
        {people.filter((p) => p.id !== editedId).map((p) => (
          <li
            key={p.id}
            data-testid={`recipient-${p.id}`}
            className={`rounded-lg border p-4 space-y-3 ${p.id === forId ? "border-accent" : "border-black/10"}`}
          >
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <h2 className="font-medium">{p.name}</h2>
              <p className="text-sm text-zinc-600"><span dir="ltr">{p.phone}</span></p>
              {p.address && (
                <p className="text-sm text-zinc-600">{[p.address, p.area, p.regionName].filter(Boolean).join(", ")}</p>
              )}
            </div>
            {p.occasions.length > 0 && (
              <ul className="text-sm space-y-1">
                {p.occasions.map((o) => (
                  <li key={o.id}>
                    <span className="font-medium">{o.name}</span>, {dayOfMonth(o)}
                    {data?.reminders && o.remind && (
                      <span className="text-zinc-600"> (reminder {o.remindDaysBefore} days before)</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {deleting === p.id ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm w-full">Delete {p.name} and their dates?</p>
                <button type="button" disabled={busy} onClick={() => remove(p.id)} className={`${SMALL} text-red-600`}>Delete</button>
                <button type="button" onClick={() => setDeleting(null)} className={SMALL}>Keep</button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {canEdit && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => (p.hasOrder ? orderAgain(p) : chooseGift(p.id))}
                    className={BUTTON_PRIMARY_CLASS}
                  >
                    {p.hasOrder ? "Order again" : "Choose a gift"}
                  </button>
                )}
                {canEdit && p.hasOrder && (
                  <button type="button" onClick={() => chooseGift(p.id)} className={SMALL}>Something new</button>
                )}
                {canEdit && (
                  <button type="button" onClick={() => setEditing(p)} className={SMALL} aria-label={`Edit ${p.name}`}>Edit</button>
                )}
                <button type="button" onClick={() => setDeleting(p.id)} className={`${SMALL} text-red-600`} aria-label={`Delete ${p.name}`}>Delete</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </StorefrontPageShell>
  );
}

export default function RecipientsPage() {
  return (
    <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
      <Recipients />
    </Suspense>
  );
}
