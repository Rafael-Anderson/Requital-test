"use client";

import { books } from "@/lib/books";
import { useBooksOn } from "@/lib/useBooks";
import { useAct, useLoad } from "@/lib/useBuying";
import Select from "@/components/ui/Select";

// The label of an order or a supplier bill. Seen only in a shop that has books running and
// made a label.
export default function PaperLabel({ source, sourceId, className = "" }: { source: "order" | "supplierbill"; sourceId: number; className?: string }) {
  const on = useBooksOn();
  const { act, busy } = useAct();
  const { data, setData } = useLoad(async () => {
    if (!on || !(await books.state()).active) return null;
    const { items } = await books.labels();
    return items.length ? { items, ...(await books.labelOf(source, sourceId)) } : null;
  }, `${on}|${source}|${sourceId}`);
  if (!data) return null;
  async function save(v: string) {
    const labelId = v ? Number(v) : null;
    if (await act(() => books.linkLabel({ source, sourceId, labelId }), labelId ? "Label saved" : "Label removed")) setData({ ...data!, labelId });
  }
  return (
    <div className={className}>
      <Select label="Label" value={data.labelId ? String(data.labelId) : ""} disabled={busy} onChange={(e) => void save(e.target.value)} tooltip="What this earned or cost is then also counted under the label. See Money, Labels.">
        <option value="">No label</option>
        {data.items
          .filter((l) => !l.archived || l.id === data.labelId)
          .map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
      </Select>
    </div>
  );
}
