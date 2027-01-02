"use client";

import { useState } from "react";
import { books, MOVE_LABELS, placeText, type MoveKind } from "@/lib/books";
import { newKey, sumMoney } from "@/lib/buying";
import { useBooks } from "@/lib/useBooks";
import Money from "@/components/Money";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import FormModal, { need } from "@/components/money/FormModal";
import { amountOf, BranchSelect, idOf } from "@/components/money/parts";

export interface MoveStart {
  kind: MoveKind;
  from?: string;
  amount?: string;
}
const PLACES = ["bank", "safe", "card"];
const WHY: Record<MoveKind, string> = {
  move: "For example: you took the cash of the week to the bank, or paid off the company card.",
  payout: "The card company or the delivery app sent you your money. Look at their list for the fee they kept.",
  owner_in: "Your own money that you gave to the shop. It is not income.",
  owner_out: "Money you took home. It is not a cost of the shop.",
  tax: "You paid VAT, or you got VAT back.",
};

export default function MoveModal({ start, who, onClose, onDone }: { start: MoveStart; who: { cardCompanies: string[]; apps: string[] }; onClose: () => void; onDone: () => void }) {
  const { state } = useBooks();
  const c = state.currency;
  const [clientKey] = useState(newKey);
  const [kind, setKind] = useState<MoveKind>(start.kind);
  const [movedOn, setMovedOn] = useState(state.today);
  const [amount, setAmount] = useState(start.amount ?? "");
  const [fee, setFee] = useState("");
  const [feeTax, setFeeTax] = useState("");
  const [from, setFrom] = useState(start.from ?? "");
  const [to, setTo] = useState("bank");
  // VAT: paid to the office, or given back by it.
  const [back, setBack] = useState(false);
  const [outletId, setOutletId] = useState("");
  const [note, setNote] = useState("");
  const hasFrom = kind === "move" || kind === "owner_out" || (kind === "tax" && !back);
  const hasTo = kind === "move" || kind === "owner_in" || kind === "payout" || (kind === "tax" && back);
  const cleared = sumMoney([amount, fee, feeTax].map((v) => Number(v) || 0), c);
  const place = (label: string, value: string, set: (v: string) => void, list = PLACES) => (
    <Select label={label} value={value} onChange={(e) => set(e.target.value)}>
      <option value="">Choose</option>
      {list.map((p) => (
        <option key={p} value={p}>
          {placeText(p)}
        </option>
      ))}
    </Select>
  );

  return (
    <FormModal
      title="Money moved"
      saveLabel="Save"
      onClose={onClose}
      onDone={onDone}
      save={async () => {
        need(amountOf(amount) > 0, kind === "payout" ? "Enter what arrived." : "Enter the amount.");
        need(!(Number(fee) < 0 || Number(feeTax) < 0), "A fee cannot be below zero.");
        need(!(Number(feeTax) && !Number(fee)), "Enter the fee without its VAT first.");
        need(kind !== "payout" || from, "Choose who paid you.");
        need(!hasFrom || from, "Choose where the money came from.");
        need(!hasTo || to, "Choose where the money went.");
        await books.addMove({
          clientKey,
          kind,
          movedOn,
          amount: Number(amount),
          ...(kind === "payout" ? { fee: Number(fee) || 0, feeTax: Number(feeTax) || 0, from } : {}),
          ...(hasFrom ? { from } : {}),
          ...(hasTo ? { to } : {}),
          outletId: idOf(outletId),
          note: note.trim() || null,
        });
        return "Saved";
      }}
    >
      <Select
        label="What happened"
        value={kind}
        onChange={(e) => {
          setKind(e.target.value as MoveKind);
          setFrom("");
        }}
      >
        {Object.entries(MOVE_LABELS).map(([k, label]) => (
          <option key={k} value={k}>
            {label}
          </option>
        ))}
      </Select>
      <p className="text-sm text-text-muted dark:text-zinc-400">{WHY[kind]} Move the money first, then write it down. Requital does not move money.</p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {kind === "tax" && (
          <Select label="Which way" value={back ? "back" : "paid"} onChange={(e) => setBack(e.target.value === "back")}>
            <option value="paid">You paid VAT</option>
            <option value="back">You got VAT back</option>
          </Select>
        )}
        {kind === "payout" && (
          <Select label="Who paid you" value={from} onChange={(e) => setFrom(e.target.value)}>
            <option value="">Choose</option>
            <optgroup label="Cards and online payments">
              {who.cardCompanies.map((p) => (
                <option key={p} value={p}>
                  {placeText(p)}
                </option>
              ))}
            </optgroup>
            <optgroup label="Delivery apps">
              {who.apps.map((p) => (
                <option key={p} value={p}>
                  {placeText(p)}
                </option>
              ))}
            </optgroup>
          </Select>
        )}
        {hasFrom && place("From", from, setFrom)}
        {hasTo && place(kind === "payout" ? "Arrived in" : "To", to, setTo, kind === "payout" ? ["bank", "safe"] : PLACES)}
        <Input label="Day" type="date" value={movedOn} min={state.startDate ?? undefined} max={state.today} onChange={(e) => setMovedOn(e.target.value)} />
        <Input label={`${kind === "payout" ? "What arrived" : "Amount"} (${c})`} type="number" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} />
        {kind === "payout" && (
          <>
            <Input label={`Fee they kept, without VAT (${c})`} type="number" min={0} step="any" value={fee} onChange={(e) => setFee(e.target.value)} />
            <Input label={`VAT on that fee (${c})`} type="number" min={0} step="any" value={feeTax} onChange={(e) => setFeeTax(e.target.value)} />
          </>
        )}
        {kind === "payout" && <BranchSelect value={outletId} onChange={setOutletId} />}
        <Input label="Note (optional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
      </div>
      {kind === "payout" && cleared > 0 && from && (
        <p className="text-sm">
          This settles{" "}
          <span className="font-bold tabular-nums">
            <Money amount={cleared} currency={c} />
          </span>{" "}
          of what {placeText(from)} holds for you.
        </p>
      )}
    </FormModal>
  );
}
