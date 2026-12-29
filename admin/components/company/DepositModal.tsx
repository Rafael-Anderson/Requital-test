"use client";

import { useState } from "react";
import { newKey } from "@/lib/buying";
import { depositOf, sales, type WaitingOrder } from "@/lib/company-sales";
import Money from "@/components/Money";
import Input from "@/components/ui/Input";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import { FormModal } from "@/components/buying/OrderModals";
import { smallText } from "@/components/company/parts";

// Money before the work: its own invoice, taken off the last one.
export default function DepositModal({ order, onClose, onMade, onDone }: { order: Pick<WaitingOrder, "id" | "number" | "total" | "currency">; onClose: () => void; onMade: (invoiceId: number) => void; onDone: () => void }) {
  const [type, setType] = useState<"percent" | "amount">("percent");
  const [value, setValue] = useState("50");
  const [clientKey] = useState(newKey);
  const amount = depositOf({ type, value: Number(value) }, order.total, order.currency);
  return (
    <FormModal
      title={`Deposit for order #${order.number}`}
      save="Make the deposit invoice"
      done="Deposit invoice made"
      onClose={onClose}
      onDone={onDone}
      submit={async () => {
        const n = Number(value);
        if (!(n > 0)) return "Enter how much.";
        if (type === "percent" ? n > 100 : n > order.total) return "A deposit cannot be more than the order.";
        onMade((await sales.deposit({ orderId: order.id, type, value: n, clientKey })).id);
      }}
    >
      <SegmentedToggle
        value={type}
        onChange={(t) => {
          setType(t);
          setValue("");
        }}
        options={[
          { value: "percent", label: "Percent" },
          { value: "amount", label: "Amount" },
        ]}
      />
      <Input label={type === "percent" ? "Percent of the order" : `Amount with tax (${order.currency})`} type="number" min={0} step="any" value={value} onChange={(e) => setValue(e.target.value)} />
      {amount !== null && type === "percent" && (
        <p className="text-sm text-text-primary dark:text-zinc-100">
          That is <Money amount={amount} currency={order.currency} /> of <Money amount={order.total} currency={order.currency} />.
        </p>
      )}
      <p className={smallText}>It is to be paid at once. The next invoice of this order takes it off again, with the same tax.</p>
    </FormModal>
  );
}
