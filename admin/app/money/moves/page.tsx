"use client";

import { useState } from "react";
import { Plus, Undo2 } from "lucide-react";
import { books, MOVE_LABELS, placeText, type Move } from "@/lib/books";
import { dayText } from "@/lib/buying";
import { promptDialog } from "@/lib/dialogs";
import { formatMoney } from "@/lib/money";
import { useAct, useLoad } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import { CardRowMenu } from "@/components/ui/CardList";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import CreateButton from "@/components/phone/CreateButton";
import MoveModal from "@/components/money/MoveModal";
import Pages from "@/components/money/Pages";
import Frame, { Chip, Hint, ListEmpty, Row, Rows } from "@/components/money/parts";

export default function MovesPage() {
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const { data, error, reload } = useLoad(() => books.moves({ page }), String(page));
  const { act } = useAct();

  async function takeBack(m: Move) {
    const reason = await promptDialog({ title: "Take this back", message: "It stays in the list, crossed out, and no longer counts. Say why.", confirmLabel: "Take back" });
    if (reason?.trim() && (await act(() => books.voidMove(m.id, reason.trim()), "Taken back"))) reload();
  }
  return (
    <Frame
      title="Money moved"
      actions={
        <CreateButton label="Write it down" onClick={() => setAdding(true)}>
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus className="size-4" />
            Write it down
          </Button>
        </CreateButton>
      }
    >
      <Hint>Payouts that arrived, cash you took to the bank, and money the owner put in or took out. None of it is income or a cost, only the fees are.</Hint>
      {!data ? (
        error ? <LoadFailed what="this list" onRetry={reload} /> : <TableSkeleton rows={5} cols={3} />
      ) : data.items.length === 0 ? (
        <ListEmpty title="Nothing yet" text="When a payout arrives or you bring cash to the bank, write it down here." />
      ) : (
        <>
          <Rows>
            {data.items.map((m) => (
              <Row
                key={m.id}
                title={m.kind === "payout" ? `Payout from ${placeText(m.from)}` : MOVE_LABELS[m.kind]}
                chip={m.voided && <Chip tone="quiet">Taken back</Chip>}
                sub={[
                  dayText(m.movedOn),
                  m.kind === "move" ? `${placeText(m.from)} to ${placeText(m.to).toLowerCase()}` : placeText(m.to ?? (m.kind === "payout" ? null : m.from)),
                  Number(m.fee) + Number(m.feeTax) > 0 && `fee ${formatMoney(Number(m.fee) + Number(m.feeTax), m.currency)}`,
                  m.note,
                ]
                  .filter(Boolean)
                  .join(", ")}
                amount={m.amount}
                currency={m.currency}
                faded={m.voided}
                end={m.voided ? undefined : <CardRowMenu label={`More actions for ${dayText(m.movedOn)}`} items={[{ label: "Take back", icon: <Undo2 className="size-3.5" />, onClick: () => void takeBack(m), danger: true }]} />}
              />
            ))}
          </Rows>
          <Pages data={data} onPage={setPage} />
        </>
      )}
      {adding && data && <MoveModal start={{ kind: "payout" }} who={data.from} onClose={() => setAdding(false)} onDone={reload} />}
    </Frame>
  );
}
