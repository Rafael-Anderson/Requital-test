"use client";

import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { clock } from "@/components/pos/FloorView";
import { CHOICE, chosen } from "@/components/pos/parts";
import { GuestsSheet, JoinSheet, PickBillSheet, SplitSheet, TableSheet, TablesSheet, tableNames, type TableAct } from "@/components/pos/table-sheets";
import { useToast } from "@/components/ui/Toast";
import { pos } from "@/lib/api";
import type { PosPlan, PosStart, PosTable, SoonBooking } from "@/lib/pos-types";
import { newKey, noAnswer, type Bill, type Till } from "@/lib/till";

export type TableDialog = { is: "seat"; table: PosTable & { id: number } } | { is: "which"; table: string; bills: Bill[] } | { is: "menu" | Exclude<TableAct, "service" | "clear" | "customer"> } | null;

// What can be done with a table. Each of these is decided by the server while it holds the
// table, so it needs the internet; ordering at an open table does not.
export default function TableDialogs({ till, plan, soon, onSeated, bill, tableBills, can, currency, dialog, onDialog, onOpened, onCleared, onCustomer }: { till: Till; plan: PosPlan | null; soon: SoonBooking[]; onSeated: () => void; bill: Bill; tableBills: Bill[]; can: PosStart["can"]; currency: string; dialog: TableDialog; onDialog: (d: TableDialog) => void; onOpened: () => void; onCleared: (b: Bill) => void; onCustomer: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  // The new bill keeps its key while nobody knows whether it was made.
  const [part, setPart] = useState(newKey);
  if (!dialog) return null;
  const close = () => onDialog(null);

  async function run(work: () => Promise<unknown>, said?: string) {
    setBusy(true);
    try {
      await till.settled();
      await work();
      close();
      if (said) toast(said);
    } catch (err) {
      toast(noAnswer(err) ? "No answer. Try again when the internet is back." : (err as Error).message, "error");
      void till.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (dialog.is === "seat") {
    // Booked for this table first, then who has another table or none yet.
    const arriving = [...soon].sort((a, b) => Number(b.tableId === dialog.table.id) - Number(a.tableId === dialog.table.id));
    return (
      <GuestsSheet
        booked={
          arriving.length > 0 && (
            <div className="space-y-2">
              {arriving.slice(0, 4).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const tab = await pos.seatBooking(b.id, newKey(), dialog.table.id);
                      till.took(tab);
                      till.open(tab.key);
                      onSeated();
                      onOpened();
                    })
                  }
                  className={`${CHOICE} ${chosen(b.tableId === dialog.table.id)} flex w-full items-center gap-3 px-4 py-2 text-start`}
                >
                  <CalendarClock className="size-5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">
                    {b.name || "Guest"}, {b.guests} {b.guests === 1 ? "guest" : "guests"}
                  </span>
                  <span className="shrink-0 tabular-nums">{clock(b.at)}</span>
                </button>
              ))}
            </div>
          )
        }
        title={`Table ${dialog.table.name}`}
        start={Math.min(2, dialog.table.seats)}
        action="Open the table"
        busy={busy}
        onClose={close}
        onSave={(n) =>
          void run(async () => {
            await till.openTable(dialog.table.id, n);
            onOpened();
          })
        }
      />
    );
  }
  if (dialog.is === "which")
    return (
      <PickBillSheet
        title={`Table ${dialog.table}`}
        bills={dialog.bills}
        currency={currency}
        onClose={close}
        onPick={(b) => {
          till.open(b.key);
          close();
          onOpened();
        }}
      />
    );
  if (dialog.is === "guests")
    return (
      <GuestsSheet
        title={tableNames(bill)}
        start={bill.guests ?? 2}
        action="Save"
        busy={busy}
        onClose={close}
        onSave={(n) => {
          till.guests(n);
          close();
        }}
      />
    );
  const others = tableBills.filter((b) => b.key !== bill.key);
  if (dialog.is === "move" && plan)
    return <TablesSheet plan={plan} bill={bill} taken={new Set(others.flatMap((b) => b.tables.map((t) => t.id)).filter((id) => !bill.tables.some((t) => t.id === id)))} busy={busy} onClose={close} onSave={(ids) => void run(async () => till.took(await pos.setTables(bill.key, ids)), "Done")} />;
  if (dialog.is === "join")
    return (
      <JoinSheet
        bill={bill}
        others={others.filter((b) => b.payments.length === 0 && b.status === "open")}
        currency={currency}
        busy={busy}
        onClose={close}
        onJoin={(b) =>
          void run(async () => {
            const tab = await pos.join(bill.key, b.key);
            till.forget(b.key);
            till.took(tab);
          }, "Now one bill")
        }
      />
    );
  if (dialog.is === "split")
    return (
      <SplitSheet
        bill={bill}
        currency={currency}
        busy={busy}
        onClose={close}
        onSplit={(lines) =>
          void run(async () => {
            till.took(...(await pos.split(bill.key, part, lines)));
            setPart(newKey());
            // The new one is on the screen: that guest pays now.
            till.open(part);
          }, "This is the new bill. The rest is still at the table.")
        }
      />
    );
  return (
    <TableSheet
      bill={bill}
      percent={bill.service?.percent ?? till.servicePercent}
      canService={can.service}
      canCustomer={can.customers}
      canClear
      canJoin={others.some((b) => b.payments.length === 0 && b.status === "open")}
      onClose={close}
      onAct={(a) => {
        if (a === "service") {
          till.service(bill.serviceOff);
          close();
        } else if (a === "clear") {
          close();
          onCleared(bill);
        } else if (a === "customer") {
          close();
          onCustomer();
        } else onDialog({ is: a });
      }}
    />
  );
}
