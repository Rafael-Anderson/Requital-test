"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { sales } from "@/lib/company-sales";
import { useBasics, useLoad } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import CreateButton from "@/components/phone/CreateButton";
import PaymentStart from "@/components/company/PaymentStart";
import Frame from "@/components/company/Frame";
import { PaymentTable } from "@/components/company/Lists";
import { ListEmpty, Pager } from "@/components/company/parts";

export default function PaymentsPage() {
  const shop = useBasics();
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const { data, error, reload } = useLoad(() => sales.payments({ page }), String(page));
  const add = (
    <Button variant="primary" onClick={() => setAdding(true)}>
      <Plus className="size-4" />
      Record a payment
    </Button>
  );
  return (
    <Frame
      title="Payments"
      actions={
        <CreateButton label="Record a payment" onClick={() => setAdding(true)}>
          {add}
        </CreateButton>
      }
    >
      {!data ? (
        error ? <LoadFailed what="payments" onRetry={reload} /> : <TableSkeleton rows={6} cols={5} />
      ) : data.data.length === 0 ? (
        <ListEmpty title="No payments yet" text="When a company pays you by bank, cash or cheque, write it down here and choose its invoices." action={add} />
      ) : (
        <>
          <PaymentTable rows={data.data} onChanged={reload} />
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
      {adding && shop && <PaymentStart currency={shop.currency} onClose={() => setAdding(false)} onDone={reload} />}
    </Frame>
  );
}
