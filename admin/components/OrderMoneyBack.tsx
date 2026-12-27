"use client";

import { useEffect, useState } from "react";
import { Undo2 } from "lucide-react";
import { getMoneyBack, giveMoneyBack } from "@/lib/api";
import type { MoneyBack, Order } from "@/lib/types";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog, promptDialog } from "@/lib/dialogs";
import { formatMoney } from "@/lib/money";

const STATE: Record<MoneyBack["given"][number]["status"], string> = {
  sending: "being sent",
  pending: "sent, not confirmed by the gateway yet",
  completed: "sent back",
  manual: "given back by hand",
  failed: "did not go through",
};

// What the shop owes the customer because the order now costs less than was paid: it was
// edited down or cancelled. Nothing is ever sent by itself. Takes no room when there is
// nothing to say.
export default function OrderMoneyBack({
  order,
  canManage,
  onChanged,
  className = "",
}: {
  order: Pick<Order, "id" | "total" | "status" | "paymentStatus">;
  canManage: boolean;
  onChanged?: () => void;
  className?: string;
}) {
  const [money, setMoney] = useState<MoneyBack | null>(null);
  const [busy, setBusy] = useState<"gateway" | "by_hand" | null>(null);
  const toast = useToast();

  useEffect(() => {
    let stale = false;
    getMoneyBack(order.id)
      .then((m) => !stale && setMoney(m))
      .catch(() => !stale && setMoney(null));
    return () => {
      stale = true;
    };
    // An edit, a cancellation or a payment changes what is owed.
  }, [order.id, order.total, order.status, order.paymentStatus]);

  if (!money || (Number(money.owed) <= 0 && money.given.length === 0)) return null;
  const { owed, currency, given } = money;
  const isOwed = Number(owed) > 0;
  const amount = formatMoney(owed, currency);
  const failedBefore = given[0]?.status === "failed";

  async function give(how: "gateway" | "by_hand") {
    let note: string | undefined;
    if (how === "gateway") {
      const yes = await confirmDialog({
        title: `Send ${amount} back?`,
        message: failedBefore
          ? "The last try did not go through. If you already refunded it in the gateway's own dashboard, do not try again: record it here instead."
          : "It goes back to the card or account the customer paid with. This cannot be undone.",
        confirmLabel: `Refund ${amount}`,
      });
      if (!yes) return;
    } else {
      const answer = await promptDialog({
        title: `Record ${amount} as given back`,
        message: "Only do this when the customer already has the money. Nothing is sent. How was it given back?",
        placeholder: "For example: cash in the shop",
        confirmLabel: "Record it",
      });
      if (answer === null) return;
      note = answer.trim();
      if (note.length < 3) {
        toast("Write a short note on how it was given back", "error");
        return;
      }
    }
    setBusy(how);
    try {
      setMoney(await giveMoneyBack(order.id, { amount: owed, how, note }));
      toast(how === "gateway" ? "Refund sent to the customer" : "Recorded as given back");
      onChanged?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : "The refund did not go through", "error");
      // Read it back: another person may have done it meanwhile.
      getMoneyBack(order.id).then(setMoney).catch(() => {});
    } finally {
      setBusy(null);
    }
  }

  return (
    <section
      aria-label="Money owed back"
      className={`rounded-2xl border p-4 max-md:rounded-[18px] ${isOwed ? "border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10" : "border-gray-200 bg-surface dark:border-white/10"} ${className}`}
    >
      <h3 className="flex items-center gap-2 text-base font-semibold">
        <Undo2 className="h-5 w-5 shrink-0" aria-hidden />
        {isOwed ? (
          <span>
            You owe the customer <Money amount={owed} currency={currency} />
          </span>
        ) : (
          "Money given back"
        )}
      </h3>
      {isOwed && money.paid !== null && (
        <p className="mt-1 text-sm text-text-muted">
          They paid <Money amount={money.paid} currency={currency} />.{" "}
          {order.status === "cancelled" ? (
            "The order was cancelled."
          ) : (
            <>
              The order now costs <Money amount={money.costsNow} currency={currency} />.
            </>
          )}{" "}
          Nothing is sent back until you choose.
        </p>
      )}
      {given.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm">
          {given.map((g) => (
            <li key={g.id} className={g.status === "failed" ? "text-danger-text dark:text-red-400" : ""}>
              <Money amount={g.amount} currency={currency} /> {STATE[g.status]}
              {g.staffName && ` by ${g.staffName}`}, {new Date(g.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
              {g.note && (
                <span className="text-text-muted">
                  {" "}
                  (<bdi>{g.note}</bdi>)
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {isOwed && canManage && (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          {money.gateway && (
            <Button variant="primary" loading={busy === "gateway"} disabled={busy !== null} onClick={() => give("gateway")}>
              Refund <Money amount={owed} currency={currency} />
            </Button>
          )}
          <Button variant="secondary" loading={busy === "by_hand"} disabled={busy !== null} onClick={() => give("by_hand")}>
            Already given back
          </Button>
        </div>
      )}
    </section>
  );
}
