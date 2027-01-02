"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { books, type Expense, type ExpenseInput } from "@/lib/books";
import { useBooks, useTeam } from "@/lib/useBooks";
import { smallerProductPhoto } from "@/lib/smaller-photo";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import ActionBar from "@/components/phone/ActionBar";
import PhotoField from "@/components/buying/PhotoField";
import CostFields, { useCost } from "@/components/money/CostFields";
import { FormError, LINK, smallText } from "@/components/money/parts";

// One cost, with the photo of its receipt first: on a phone that is how it starts. A
// repeating cost comes here filled in, to be looked at and saved.
export default function ExpenseForm({ waiting }: { waiting?: Expense }) {
  const router = useRouter();
  const toast = useToast();
  const { state } = useBooks();
  const team = useTeam();
  const cost = useCost(waiting);
  const [spentOn, setSpentOn] = useState(waiting?.spentOn ?? state.today);
  const [staff, setStaff] = useState("");
  const [paidTo, setPaidTo] = useState(waiting?.paidTo ?? "");
  const [trn, setTrn] = useState(waiting?.paidToTrn ?? "");
  const [number, setNumber] = useState(waiting?.receiptNumber ?? "");
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const c = cost.read();
    if (typeof c === "string") return setError(c);
    if (!spentOn) return setError("Enter the day.");
    if (c.paidWith === "staff" && !staff) return setError("Choose who paid.");
    const d: ExpenseInput = { ...c, spentOn, staffUserId: c.paidWith === "staff" ? Number(staff) : null, paidTo: paidTo.trim() || null, paidToTrn: trn.trim() || null, receiptNumber: number.trim() || null };
    setBusy(true);
    setError(null);
    try {
      const saved = await (waiting ? books.confirmExpense(waiting.id, d) : books.addExpense(d));
      if (photo)
        try {
          await books.saveFile(saved.id, await smallerProductPhoto(photo));
        } catch {
          toast("The cost is saved. The photo is not: add it again here.", "error");
          return router.push(`/money/costs/${saved.id}`);
        }
      toast(`${saved.number} saved`);
      router.push("/money/costs");
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : "Could not save the cost");
    }
  }

  return (
    <form
      className="max-w-3xl space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Card>
        <PhotoField label="Photo of the receipt" file={photo} onChange={setPhoto} />
      </Card>
      <Card className="space-y-4">
        <CostFields cost={cost} paid={["bank", "cash", "card", "staff", "owner"]} />
        {cost.v.paidWith === "staff" && (
          <div className="sm:max-w-[calc(50%-0.5rem)]">
            <Select label="Who paid" value={staff} onChange={(e) => setStaff(e.target.value)}>
              <option value="">Choose</option>
              {(team ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
            <p className="mt-1 text-xs text-text-muted dark:text-zinc-400">You owe them this until you write down that you paid it back.</p>
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Day on the receipt" type="date" value={spentOn} min={state.startDate ?? undefined} max={state.today} onChange={(e) => setSpentOn(e.target.value)} />
          <Input label="Paid to (optional)" value={paidTo} maxLength={120} onChange={(e) => setPaidTo(e.target.value)} />
          <Input label="Receipt number (optional)" value={number} maxLength={60} onChange={(e) => setNumber(e.target.value)} />
          <Input label="Their tax number (optional)" value={trn} maxLength={20} tooltip="TRN on the receipt. Your accountant may ask for it when you want the VAT back." onChange={(e) => setTrn(e.target.value)} />
        </div>
      </Card>
      {!waiting && (
        <p className={smallText}>
          Paid for many months at once, or bought a van or a fridge? Add it under{" "}
          <Link href="/money/over-time" className={LINK}>
            Over time
          </Link>
          . A supplier bill goes under Buying.
        </p>
      )}
      <FormError>{error}</FormError>
      <ActionBar desktop="md:flex md:justify-end md:gap-2">
        <Button type="submit" variant="primary" loading={busy}>
          Save the cost
        </Button>
      </ActionBar>
    </form>
  );
}
