"use client";

import { useState } from "react";
import { HandHelping, ReceiptText, UtensilsCrossed } from "lucide-react";
import Money from "@/components/Money";
import { MAIN, PLAIN, SOFT, TITLE } from "@/components/phone/look";
import { minutesSince, useNow } from "@/components/pos/FloorView";
import Sheet from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";
import { pos } from "@/lib/api";
import { promptDialog } from "@/lib/dialogs";
import type { GuestRequest } from "@/lib/pos-types";
import { noAnswer } from "@/lib/till";

export const requestSays = (r: GuestRequest) => (r.kind === "order" ? `Table ${r.table.name} wants to order` : r.kind === "bill" ? `Table ${r.table.name} wants to pay` : `Table ${r.table.name} asks for you`);
const ICON = { order: UtensilsCrossed, bill: ReceiptText, help: HandHelping };

/** Orders and calls that guests sent from their own phones. */
export default function RequestsSheet({ list, currency, onChange, onClose }: { list: GuestRequest[]; currency: string; onChange: () => Promise<void>; onClose: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const now = useNow();
  async function answer(r: GuestRequest, how: "accept" | "refuse" | "done") {
    let reason: string | null | undefined;
    if (how === "refuse") {
      reason = await promptDialog({ title: `Say no to table ${r.table.name}?`, message: "The guests see this on their phone. You can leave it empty.", defaultValue: "", confirmLabel: "Say no", placeholder: "For example: the kitchen is closed" });
      if (reason === null) return;
    }
    setBusy(true);
    try {
      await pos.guestAnswer(r.id, how, reason?.trim().slice(0, 140) || undefined);
      if (how === "accept") toast(`On the bill of table ${r.table.name}`);
    } catch (err) {
      toast(noAnswer(err) ? "No answer. Try again when the internet is back." : (err as Error).message, "error");
    } finally {
      await onChange();
      setBusy(false);
    }
  }
  return (
    <Sheet title="From the tables" onClose={onClose}>
      <ul className="space-y-2.5 px-1 pb-4">
        {!list.length && <li className={`py-6 text-center text-base ${SOFT}`}>Nobody is waiting.</li>}
        {list.map((r) => {
          const Icon = ICON[r.kind];
          return (
            <li key={r.id} className="rounded-[18px] border border-border bg-white p-3 dark:border-white/10 dark:bg-zinc-900" data-testid="guest-request">
              <div className="mb-3 flex items-start gap-3 px-1">
                <span className="flex size-12 shrink-0 items-center justify-center rounded-[14px] bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-brand-mint">
                  <Icon className="size-6" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className={`text-lg font-bold leading-tight ${TITLE}`}>{requestSays(r)}</h3>
                  <p className={`text-[15px] ${SOFT}`}>{minutesSince(r.at, now)}</p>
                </div>
                {r.total !== null && (
                  <span className={`shrink-0 text-lg font-bold tabular-nums ${TITLE}`}>
                    <Money amount={r.total} currency={currency} />
                  </span>
                )}
              </div>
              {r.items.length > 0 && (
                <ul className="mb-3 space-y-1 px-1">
                  {r.items.map((i, k) => (
                    <li key={k} className={`text-base ${TITLE}`}>
                      <span className="font-semibold">
                        {i.quantity} x {[i.name, i.variantLabel].filter(Boolean).join(", ")}
                      </span>
                      {i.picks.length > 0 && <span className={`block ps-5 text-[15px] ${SOFT}`}>{i.picks.map((p) => (p.quantity > 1 ? `${p.quantity} x ${p.name}` : p.name)).join(", ")}</span>}
                      {i.note && <span className="block ps-5 text-[15px] font-semibold text-warning-text dark:text-amber-300">{i.note}</span>}
                    </li>
                  ))}
                </ul>
              )}
              {r.kind === "order" ? (
                <div className="grid grid-cols-[1fr_2fr] gap-2">
                  <button type="button" disabled={busy} onClick={() => void answer(r, "refuse")} className={PLAIN}>
                    Say no
                  </button>
                  <button type="button" disabled={busy} onClick={() => void answer(r, "accept")} className={`${MAIN} !min-h-[52px] !rounded-[14px]`}>
                    Accept
                  </button>
                </div>
              ) : (
                <button type="button" disabled={busy} onClick={() => void answer(r, "done")} className={`${MAIN} !min-h-[52px] !rounded-[14px]`}>
                  I am going
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
