"use client";

import { useState, type ReactNode } from "react";
import { useParams } from "next/navigation";
import { Undo2 } from "lucide-react";
import { books, filePath, PAID_LABELS, placeText, TAX_LABELS } from "@/lib/books";
import { dayText } from "@/lib/buying";
import { promptDialog } from "@/lib/dialogs";
import { smallerProductPhoto } from "@/lib/smaller-photo";
import { useAct, useLoad } from "@/lib/useBuying";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { PhotoButtons } from "@/components/buying/PhotoField";
import PrivatePhoto from "@/components/buying/PrivatePhoto";
import { CATEGORY_LABELS } from "@/components/money/CostFields";
import ExpenseForm from "@/components/money/ExpenseForm";
import InBooks from "@/components/money/InBooks";
import PaidBackModal from "@/components/money/PaidBackModal";
import Frame, { Chip, Fact, HEADING, smallText } from "@/components/money/parts";

export default function CostPage() {
  const id = Number(useParams<{ id: string }>().id);
  const { data: e, error, reload, setData } = useLoad(() => books.expense(id), String(id));
  const { act, busy } = useAct();
  const [back, setBack] = useState(false);

  async function takeBack() {
    const reason = await promptDialog({ title: `Take back ${e!.number}`, message: "It stays in the list, crossed out, and no longer counts. Say why.", confirmLabel: "Take back" });
    if (reason?.trim() && (await act(() => books.voidExpense(id, reason.trim()), "Taken back"))) reload();
  }
  async function photo(f: File) {
    const now = await act(async () => books.saveFile(id, await smallerProductPhoto(f)), "Photo saved");
    if (now) setData(now);
  }

  if (!e)
    return (
      <Frame title="Cost" back="/money/costs">
        {error ? <LoadFailed what="this cost" onRetry={reload} /> : <TableSkeleton rows={4} cols={2} />}
      </Frame>
    );
  if (e.waiting && !e.voided)
    return (
      <Frame
        title={`Confirm: ${e.description}`}
        under={<p className={`mt-1 ${smallText}`}>It repeats, so it is filled in. Check the amount and the day, then save it.</p>}
        back="/money/costs"
        actions={
          <Button onClick={() => void takeBack()} disabled={busy}>
            Not this time
          </Button>
        }
      >
        <ExpenseForm waiting={e} />
      </Frame>
    );
  const facts: [string, ReactNode][] = [
    ["Day", dayText(e.spentOn)],
    ["What for", CATEGORY_LABELS[e.category] ?? e.category],
    ["Paid with", e.paidWith === "staff" ? `${e.staffName ?? "A team member"}, with their own money` : PAID_LABELS[e.paidWith]],
    ["VAT", e.taxKind === "standard" || e.taxKind === "reverse" ? <Money key="t" amount={e.taxAmount} currency={e.currency} /> : TAX_LABELS[e.taxKind]],
    ["Without VAT", <Money key="n" amount={e.netAmount} currency={e.currency} />],
    ["Paid to", e.paidTo],
    ["Their tax number", e.paidToTrn],
    ["Receipt number", e.receiptNumber],
    ["Branch", e.outletName],
    ["Label", e.labelName],
    ["Paid back", e.paidBackOn && `${dayText(e.paidBackOn)}, ${placeText(e.paidBackWith).toLowerCase()}`],
  ];
  return (
    <Frame
      title={e.description}
      under={
        <p className={`mt-1 flex items-center gap-2 ${smallText}`}>
          {e.number} {e.voided && <Chip tone="quiet">Taken back: {e.voidReason}</Chip>}
        </p>
      }
      back="/money/costs"
      actions={
        !e.voided && (
          <>
            <Button onClick={() => void takeBack()} disabled={busy}>
              <Undo2 className="size-4" />
              Take back
            </Button>
            {e.paidWith === "staff" && !e.paidBackOn && (
              <Button variant="primary" onClick={() => setBack(true)}>
                Paid back
              </Button>
            )}
          </>
        )
      }
    >
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-4">
          <Card>
            <p className={`text-3xl font-extrabold tracking-[-0.02em] tabular-nums ${e.voided ? "line-through opacity-60" : ""}`}>
              <Money amount={e.total} currency={e.currency} />
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
              {facts.map(([label, v]) => v && <Fact key={label} label={label}>{v}</Fact>)}
            </dl>
          </Card>
          <InBooks source="expense" sourceId={e.id} />
        </div>
        <Card>
          <h2 className={`mb-3 ${HEADING}`}>Receipt</h2>
          {e.hasFile ? <PrivatePhoto key={e.fileType} path={filePath(e.id)} alt={`Receipt of ${e.description}`} className="w-full rounded-xl" /> : <p className={`mb-3 ${smallText}`}>No photo yet.</p>}
          {!e.voided && (
            <div className="mt-3">
              <PhotoButtons disabled={busy} uploadLabel={e.hasFile ? "Choose another" : "Choose a file"} onFile={(f) => void photo(f)} />
            </div>
          )}
        </Card>
      </div>
      {back && <PaidBackModal expense={e} onClose={() => setBack(false)} onDone={reload} />}
    </Frame>
  );
}
