"use client";

import { useState } from "react";
import { MAIN, SOFT, TITLE } from "@/components/phone/look";
import Sheet from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";
import { ticketAbout, ticketTitle } from "@/lib/kitchen";
import type { KitchenTicket } from "@/lib/pos-types";
import { noAnswer } from "@/lib/till";

/** What the kitchen and the bar finished: bring it, then say so. */
export default function ReadySheet({ list, stations, onServed, onClose }: { list: KitchenTicket[]; stations: { id: number; name: string }[]; onServed: (t: KitchenTicket) => Promise<void>; onClose: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<number | null>(null);
  async function bring(t: KitchenTicket) {
    setBusy(t.id);
    try {
      await onServed(t);
    } catch (err) {
      toast(noAnswer(err) ? "No answer. Try again when the internet is back." : (err as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }
  return (
    <Sheet title="Ready to bring" onClose={onClose}>
      <ul className="space-y-2.5 px-1 pb-4">
        {!list.length && <li className={`py-6 text-center text-base ${SOFT}`}>Nothing is waiting.</li>}
        {list.map((t) => {
          const from = [...new Set(t.items.map((i) => stations.find((s) => s.id === i.stationId)?.name))].filter(Boolean).join(", ");
          return (
            <li key={t.id} className="rounded-[18px] border border-border bg-white p-3 dark:border-white/10 dark:bg-zinc-900" data-testid="ready-ticket">
              <div className="px-1">
                <h3 className={`text-lg font-bold ${TITLE}`}>{ticketTitle(t)}</h3>
                <p className={`text-[15px] ${SOFT}`}>{[from, ticketAbout(t)].filter(Boolean).join(", ")}</p>
                <ul className="mb-3 mt-1.5 space-y-0.5">
                  {t.items.map((i) => (
                    <li key={i.id} className={`text-base ${i.parent === null ? "font-semibold" : "ps-5"} ${TITLE}`}>
                      {(i.parent === null || i.quantity > 1) && `${i.quantity} x `}
                      {[i.name, i.variantLabel].filter(Boolean).join(", ")}
                    </li>
                  ))}
                </ul>
              </div>
              <button type="button" disabled={busy !== null} onClick={() => void bring(t)} className={`${MAIN} !min-h-[52px] !rounded-[14px]`}>
                {t.atTable ? "Brought to the table" : "Handed over"}
              </button>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
