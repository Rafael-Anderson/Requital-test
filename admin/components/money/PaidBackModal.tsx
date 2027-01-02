"use client";

import { useState } from "react";
import { books, type Expense } from "@/lib/books";
import { formatMoney } from "@/lib/money";
import { useBooks } from "@/lib/useBooks";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import FormModal from "@/components/money/FormModal";

export default function PaidBackModal({ expense, onClose, onDone }: { expense: Expense; onClose: () => void; onDone: () => void }) {
  const { state } = useBooks();
  const [paidOn, setPaidOn] = useState(state.today);
  const [paidWith, setPaidWith] = useState<"bank" | "cash">("bank");
  return (
    <FormModal
      size="sm"
      title={`Paid back to ${expense.staffName ?? "staff"}`}
      saveLabel="Save"
      onClose={onClose}
      onDone={onDone}
      save={async () => {
        await books.paidBack(expense.id, { paidOn, paidWith });
        return "Saved";
      }}
    >
      <p className="text-sm text-text-muted dark:text-zinc-400">Give them {formatMoney(expense.total, expense.currency)} first, then write it down here. Requital does not move money.</p>
      <Input label="Day" type="date" value={paidOn} max={state.today} onChange={(e) => setPaidOn(e.target.value)} />
      <Select label="How" value={paidWith} onChange={(e) => setPaidWith(e.target.value as "bank" | "cash")}>
        <option value="bank">Bank transfer</option>
        <option value="cash">Cash from the shop</option>
      </Select>
    </FormModal>
  );
}
