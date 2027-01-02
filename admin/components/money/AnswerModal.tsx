"use client";

import { useState } from "react";
import { books, type Account, type ChoiceSource } from "@/lib/books";
import { formatMoney } from "@/lib/money";
import { useAccounts } from "@/lib/useBooks";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import FormModal, { need } from "@/components/money/FormModal";

export interface Question {
  source: ChoiceSource;
  sourceId: number;
  title: string;
  amount: string;
  direction: "in" | "out";
}
// Mirrors CHOSEN in backend/src/books/ledger.service.ts.
const PLACES = ["bank", "safe", "card", "gateway"];
const OTHERS = ["capital", "drawings", "prepaid", "staff", "loan"];

export default function AnswerModal({ q, currency, onClose, onDone }: { q: Question; currency: string; onClose: () => void; onDone: () => void }) {
  const accounts = useAccounts();
  const [accountId, setAccountId] = useState("");
  const [note, setNote] = useState("");
  const list = (accounts ?? []).filter((a) => !a.archived);
  const groups: [string, (a: Account) => boolean][] = [
    [q.direction === "in" ? "The money is here" : "It was paid from", (a) => PLACES.includes(a.role ?? "")],
    ["A cost", (a) => a.type === "cost"],
    ["Income, or something you gave away", (a) => a.type === "income"],
    ["Something else", (a) => OTHERS.includes(a.role ?? "") || (!a.role && !["cost", "income"].includes(a.type))],
  ];
  return (
    <FormModal
      title={q.title}
      saveLabel="Save"
      onClose={onClose}
      onDone={onDone}
      save={async () => {
        need(accountId, "Choose one.");
        await books.choose({ source: q.source, sourceId: q.sourceId, accountId: Number(accountId), ...(note.trim() ? { note: note.trim() } : {}) });
        return "Saved";
      }}
    >
      <p className="text-sm text-text-muted dark:text-zinc-400">
        {q.source === "giftcard"
          ? `Somebody made this gift card of ${formatMoney(q.amount, currency)} by hand. Was it sold, or did you give it away? If you gave it away, choose Discounts given.`
          : q.source === "cashmove"
            ? `${formatMoney(q.amount, currency)} ${q.direction === "in" ? "was put into" : "was taken out of"} the till. ${q.direction === "in" ? "Where did it come from?" : "What was it for?"}`
            : `${formatMoney(q.amount, currency)} ${q.direction === "in" ? "was marked as paid, but not how. Where is the money?" : "was given back, but not how. Where did it come from?"}`}
      </p>
      <Select label={q.direction === "in" ? "Where is it" : "What was it"} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
        <option value="">Choose</option>
        {groups.map(([label, mine]) => {
          const found = list.filter(mine);
          return (
            found.length > 0 && (
              <optgroup key={label} label={label}>
                {found.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </optgroup>
            )
          );
        })}
      </Select>
      <Input label="Note (optional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
    </FormModal>
  );
}
