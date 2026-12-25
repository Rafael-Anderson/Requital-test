"use client";

import { useState } from "react";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";

const UNITS = [
  { minutes: 1, label: "minutes" },
  { minutes: 60, label: "hours" },
  { minutes: 1440, label: "days" },
];
const LONGEST = 60 * 1440;
const unitOf = (minutes: number | null) => (!minutes ? 60 : (UNITS.findLast((u) => minutes % u.minutes === 0)?.minutes ?? 1));

// "4 hours", kept as minutes. Empty = null.
export default function NoticeField({ label, minutes, placeholder, onChange }: { label: string; minutes: number | null; placeholder?: string; onChange: (minutes: number | null) => void }) {
  const [unit, setUnit] = useState(() => unitOf(minutes));
  const set = (n: number, u: number) => onChange(Math.min(LONGEST, Math.max(0, Math.round(n)) * u));
  return (
    <div className="flex max-w-xs items-end gap-2">
      <Input
        wrapperClassName="min-w-0 flex-1"
        label={label}
        type="number"
        min="0"
        step="1"
        placeholder={placeholder}
        value={minutes === null ? "" : String(minutes / unit)}
        onChange={(e) => (e.target.value === "" ? onChange(null) : set(Number(e.target.value), unit))}
      />
      <div className="w-28 shrink-0">
        <Select
          aria-label={`${label}, unit`}
          value={unit}
          onChange={(e) => {
            const next = Number(e.target.value);
            setUnit(next);
            if (minutes !== null) set(minutes / unit, next);
          }}
        >
          {UNITS.map((u) => (
            <option key={u.minutes} value={u.minutes}>
              {u.label}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}
