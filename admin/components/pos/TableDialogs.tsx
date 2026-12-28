"use client";

import { useState } from "react";
import { GuestsSheet, JoinSheet, PickBillSheet, SplitSheet, TableSheet, TablesSheet, tableNames, type TableAct } from "@/components/pos/table-sheets";
import { useToast } from "@/components/ui/Toast";
import { pos } from "@/lib/api";
import type { PosPlan, PosStart, PosTable } from "@/lib/pos-types";
import { newKey, noAnswer, type Bill, type Till } from "@/lib/till";

export type TableDialog = { is: "seat"; table: PosTable & { id: number } } | { is: "which"; table: string; bills: Bill[] } | { is: "menu" | Exclude<TableAct, "service" | "clear" | "customer"> } | null;

// What can be done with a table. Each of these is decided by the server while it holds the
// table, so it needs the internet; ordering at an open table does not.
export default function TableDialogs({ till, plan, bill, tableBills, can, currency, dialog, onDialog, onOpened, onCleared, onCustomer }: { till: Till; plan: PosPlan | null; bill: Bill; tableBills: Bill[]; can: PosStart["can"]; currency: string; dialog: TableDialog; onDialog: (d: TableDialog) => void; onOpened: () => void; onCleared: (b: Bill) => void; onCustomer: () => void }) {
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

  if (dialog.is === "seat")
    return (
      <GuestsSheet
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
