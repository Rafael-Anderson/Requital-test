"use client";

import { useState } from "react";
import { periodOf, type PeriodKey } from "@/lib/books";
import { useBooks } from "@/lib/useBooks";
import DateRangePicker, { type DateRange } from "@/components/ui/DateRangePicker";
import Select from "@/components/ui/Select";

const NAMES: Record<PeriodKey, string> = { month: "This month", last: "Last month", quarter: "Last three months", year: "This year", own: "Choose the days" };

export function usePeriod(start: Exclude<PeriodKey, "own"> = "month", given?: DateRange) {
  const { state } = useBooks();
  const [key, setKey] = useState<PeriodKey>(given ? "own" : start);
  const [range, setRange] = useState<DateRange>(given ?? periodOf(start, state.today));
  return {
    key,
    range,
    set: (k: PeriodKey) => {
      setKey(k);
      if (k !== "own") setRange(periodOf(k, state.today));
    },
    setRange,
  };
}

export default function Period({ value }: { value: ReturnType<typeof usePeriod> }) {
  return (
    <>
      <Select label="Time" value={value.key} onChange={(e) => value.set(e.target.value as PeriodKey)}>
        {Object.entries(NAMES).map(([k, n]) => (
          <option key={k} value={k}>
            {n}
          </option>
        ))}
      </Select>
      {value.key === "own" && (
        <div className="self-end max-md:col-span-full">
          <DateRangePicker value={value.range} onChange={(r) => r.from && r.to && value.setRange(r)} />
        </div>
      )}
    </>
  );
}
