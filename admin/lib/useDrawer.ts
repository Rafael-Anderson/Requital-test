"use client";

import { useCallback, useEffect, useState } from "react";
import { pos } from "./api";
import type { PosTill } from "./pos-types";

const PLACE = "requital_till_drawer";
const read = (outletId: number) => {
  try {
    return Number(localStorage.getItem(`${PLACE}_${outletId}`)) || null;
  } catch {
    return null;
  }
};

// Which till this device works on, and whether it is open. A device keeps its till until
// somebody chooses another one.
export function useDrawer(outletId: number | null) {
  const [got, setGot] = useState<{ outletId: number; tills: PosTill[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const load = useCallback(async () => {
    if (!outletId) return;
    try {
      const tills = await pos.tills(outletId);
      setGot({ outletId, tills });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [outletId]);
  useEffect(() => {
    let live = true;
    if (outletId)
      pos
        .tills(outletId)
        .then((tills) => live && (setGot({ outletId, tills }), setFailed(false)))
        .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [outletId]);
  const tills = got && got.outletId === outletId ? got.tills : null;
  const usable = tills?.filter((t) => t.active) ?? [];
  const mine = outletId ? (picked ?? read(outletId)) : null;
  const till = usable.find((t) => t.id === mine) ?? (usable.length === 1 ? usable[0] : null);
  return {
    tills: tills && usable,
    till,
    shiftId: till?.shift?.id ?? null,
    failed: failed && !tills,
    reload: load,
    pick: (id: number) => {
      setPicked(id);
      try {
        if (id && outletId) localStorage.setItem(`${PLACE}_${outletId}`, String(id));
      } catch {
        // Asked again next time.
      }
    },
    set: (next: PosTill[]) => outletId && setGot({ outletId, tills: next }),
  };
}
export type Drawer = ReturnType<typeof useDrawer>;
