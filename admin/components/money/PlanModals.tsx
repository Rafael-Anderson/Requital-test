"use client";

import { useState } from "react";
import { books, type Asset, type Loan } from "@/lib/books";
import { newKey } from "@/lib/buying";
import { useBooks } from "@/lib/useBooks";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import CostFields, { useCost } from "@/components/money/CostFields";
import FormModal, { need } from "@/components/money/FormModal";
import { amountOf, smallText } from "@/components/money/parts";

interface P {
  onClose: () => void;
  onDone: () => void;
}
const given = <T,>(c: T | string): T => {
  if (typeof c === "string") throw new Error(c);
  return c;
};

export function RepeatingModal(p: P) {
  const { state } = useBooks();
  const cost = useCost();
  const [every, setEvery] = useState("1");
  const [firstOn, setFirstOn] = useState(state.today);
  const [endsOn, setEndsOn] = useState("");
  return (
    <FormModal
      {...p}
      title="New repeating cost"
      saveLabel="Save"
      save={async () => {
        const c = given(cost.read());
        need(firstOn, "Enter the first day.");
        await books.addRepeating({ ...c, everyMonths: Number(every), firstOn, endsOn: endsOn || null });
        return "Saved";
      }}
    >
      <p className={smallText}>On its day it shows up under Needs a look. It counts when somebody says that it was paid.</p>
      <CostFields cost={cost} paid={["bank", "cash", "card", "owner"]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Select label="How often" value={every} onChange={(e) => setEvery(e.target.value)}>
          {[
            ["1", "Every month"],
            ["2", "Every 2 months"],
            ["3", "Every 3 months"],
            ["6", "Every 6 months"],
            ["12", "Every year"],
          ].map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </Select>
        <Input label="First day" type="date" value={firstOn} min={state.startDate ?? undefined} onChange={(e) => setFirstOn(e.target.value)} />
        <Input label="Last day (optional)" type="date" value={endsOn} min={firstOn} onChange={(e) => setEndsOn(e.target.value)} />
      </div>
    </FormModal>
  );
}

export function SpreadModal(p: P) {
  const { state } = useBooks();
  const cost = useCost();
  const [paidOn, setPaidOn] = useState(state.today);
  const [firstMonth, setFirstMonth] = useState(state.today.slice(0, 7));
  const [months, setMonths] = useState("12");
  return (
    <FormModal
      {...p}
      title="Paid ahead for many months"
      saveLabel="Save"
      save={async () => {
        const c = given(cost.read());
        need(paidOn && /^\d{4}-\d{2}$/.test(firstMonth), "Enter the day and the first month.");
        need(Number(months) >= 2, "Enter two months or more.");
        await books.addSpread({ ...c, paidOn, firstMonth, months: Number(months) });
        return "Saved";
      }}
    >
      <p className={smallText}>A year of rent or a trade licence is paid once. Each month gets its part of the cost, so one month does not look bad and the others too good.</p>
      <CostFields cost={cost} paid={["bank", "cash", "card", "owner"]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Input label="Paid on" type="date" value={paidOn} max={state.today} onChange={(e) => setPaidOn(e.target.value)} />
        <Input label="First month it is for" type="month" value={firstMonth} onChange={(e) => setFirstMonth(e.target.value)} />
        <Input label="For how many months" type="number" min={2} max={600} step={1} value={months} onChange={(e) => setMonths(e.target.value)} />
      </div>
    </FormModal>
  );
}

export function AssetModal(p: P) {
  const { state } = useBooks();
  const cost = useCost();
  const [name, setName] = useState("");
  const [boughtOn, setBoughtOn] = useState(state.today);
  const [years, setYears] = useState("5");
  const [leftover, setLeftover] = useState("");
  const [lostBefore, setLostBefore] = useState("");
  const early = boughtOn < state.startDate!;
  return (
    <FormModal
      {...p}
      title="Something you own"
      saveLabel="Save"
      save={async () => {
        need(name.trim(), "Say what it is.");
        const { clientKey, total, taxKind, taxRate, taxAmount, currency, paidWith, outletId } = given(cost.read(true));
        need(boughtOn, "Enter the day you bought it.");
        const months = Math.round(Number(years) * 12);
        need(months >= 1, "Enter how many years you will use it.");
        await books.addAsset({ clientKey, total, taxKind, taxRate, taxAmount, currency, paidWith, outletId, name: name.trim(), boughtOn, months, leftover: Number(leftover) || 0, ...(early ? { lostBefore: Number(lostBefore) || 0 } : {}) });
        return "Saved";
      }}
    >
      <p className={smallText}>A van or a fridge is worth a little less every month. That part is a cost of the month. Small things go under Costs.</p>
      <Input label="What is it" value={name} maxLength={120} placeholder="Delivery van" onChange={(e) => setName(e.target.value)} />
      <CostFields cost={cost} paid={["bank", "cash", "card", "owner"]} asset labels={false} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input label="Bought on" type="date" value={boughtOn} max={state.today} onChange={(e) => setBoughtOn(e.target.value)} />
        <Input label="Years you will use it" type="number" min={0} step="any" value={years} onChange={(e) => setYears(e.target.value)} />
        <Input label="Worth at the end (optional)" type="number" min={0} step="any" value={leftover} tooltip="What you think you can still sell it for after those years." onChange={(e) => setLeftover(e.target.value)} />
        {early && <Input label="Value lost before your books started" type="number" min={0} step="any" value={lostBefore} onChange={(e) => setLostBefore(e.target.value)} />}
      </div>
      <p className={smallText}>Ask your accountant for the number of years if you are not sure.</p>
    </FormModal>
  );
}

export function SellModal({ asset, ...p }: P & { asset: Asset }) {
  const { state } = useBooks();
  const [soldOn, setSoldOn] = useState(state.today);
  const [soldFor, setSoldFor] = useState("");
  const [tax, setTax] = useState("");
  const [into, setInto] = useState<"bank" | "cash">("bank");
  return (
    <FormModal
      {...p}
      size="sm"
      title={`${asset.name} is gone`}
      saveLabel="Save"
      save={async () => {
        need(amountOf(soldFor) >= 0, "Enter what you got, or 0 if you got nothing.");
        await books.sellAsset(asset.id, { soldOn, soldFor: Number(soldFor), ...(Number(tax) ? { taxAmount: Number(tax) } : {}), paidInto: into });
        return "Saved";
      }}
    >
      <Input label="Sold or thrown away on" type="date" value={soldOn} max={state.today} onChange={(e) => setSoldOn(e.target.value)} />
      <Input label={`What you got for it, with VAT (${asset.currency})`} type="number" min={0} step="any" value={soldFor} onChange={(e) => setSoldFor(e.target.value)} />
      <Input label="VAT in it (optional)" type="number" min={0} step="any" value={tax} onChange={(e) => setTax(e.target.value)} />
      <PlaceSelect label="The money went to" value={into} onChange={setInto} />
    </FormModal>
  );
}

const PlaceSelect = ({ label, value, onChange }: { label: string; value: "bank" | "cash"; onChange: (v: "bank" | "cash") => void }) => (
  <Select label={label} value={value} onChange={(e) => onChange(e.target.value as "bank" | "cash")}>
    <option value="bank">Bank</option>
    <option value="cash">Cash in the shop</option>
  </Select>
);

export function LoanModal(p: P) {
  const { state } = useBooks();
  const [clientKey] = useState(newKey);
  const [lender, setLender] = useState("");
  const [takenOn, setTakenOn] = useState(state.today);
  const [amount, setAmount] = useState("");
  const [into, setInto] = useState<"bank" | "cash">("bank");
  return (
    <FormModal
      {...p}
      size="sm"
      title="New loan"
      saveLabel="Save"
      save={async () => {
        need(lender.trim(), "Say who lent you the money.");
        need(amountOf(amount) > 0, "Enter the amount.");
        await books.addLoan({ clientKey, lender: lender.trim(), takenOn, amount: Number(amount), paidInto: into });
        return "Saved";
      }}
    >
      <p className={smallText}>The money you got is not income. What you pay back is not a cost, only the interest is.</p>
      <Input label="Who lent it" value={lender} maxLength={120} onChange={(e) => setLender(e.target.value)} />
      <Input label={`Amount (${state.currency})`} type="number" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <Input label="Day" type="date" value={takenOn} min={state.startDate ?? undefined} max={state.today} onChange={(e) => setTakenOn(e.target.value)} />
      <PlaceSelect label="The money went to" value={into} onChange={setInto} />
    </FormModal>
  );
}

export function PayLoanModal({ loan, ...p }: P & { loan: Loan }) {
  const { state } = useBooks();
  const [clientKey] = useState(newKey);
  const [paidOn, setPaidOn] = useState(state.today);
  const [principal, setPrincipal] = useState("");
  const [interest, setInterest] = useState("");
  const [paidWith, setPaidWith] = useState<"bank" | "cash">("bank");
  return (
    <FormModal
      {...p}
      size="sm"
      title={`Paid back to ${loan.lender}`}
      saveLabel="Save"
      save={async () => {
        need(Number(principal) >= 0 && Number(interest) >= 0 && Number(principal) + Number(interest) > 0, "Enter what was paid.");
        await books.payLoan(loan.id, { clientKey, paidOn, paidWith, principal: Number(principal) || 0, interest: Number(interest) || 0 });
        return "Saved";
      }}
    >
      <Input label={`Of the loan itself (${loan.currency})`} type="number" min={0} step="any" value={principal} onChange={(e) => setPrincipal(e.target.value)} />
      <Input label={`Interest and fees (${loan.currency})`} type="number" min={0} step="any" value={interest} onChange={(e) => setInterest(e.target.value)} />
      <Input label="Day" type="date" value={paidOn} min={loan.takenOn} max={state.today} onChange={(e) => setPaidOn(e.target.value)} />
      <PlaceSelect label="Paid from" value={paidWith} onChange={setPaidWith} />
    </FormModal>
  );
}
