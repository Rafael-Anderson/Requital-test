"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Circle, Copy, Minus, Pencil, Plus, Square, Trash2, UsersRound } from "lucide-react";
import AppLoading from "@/components/AppLoading";
import { MAIN, PLAIN, SOFT, TITLE } from "@/components/phone/look";
import { CHOICE, FIELD, RoundButton, chosen } from "@/components/pos/parts";
import { PlanMap, placeOf, planRows } from "@/components/pos/PlanMap";
import { BranchSheet, PosNotReady, usePosStart } from "@/components/pos/TillApp";
import { useToast } from "@/components/ui/Toast";
import { pos } from "@/lib/api";
import { confirmDialog, promptDialog } from "@/lib/dialogs";
import { fits, freePlace, nextName, planProblem } from "@/lib/floor-plan";
import { PLAN_HEIGHT, PLAN_WIDTH, type PosFloor, type PosTable } from "@/lib/pos-types";
import { useUnsavedChangesGuard } from "@/lib/useUnsavedChangesGuard";

/** Draw the room once: drag the tables where they stand. */
export default function FloorEditor() {
  const { start, problem, outletId, choose, retry } = usePosStart();
  const router = useRouter();
  const [branch, setBranch] = useState(false);
  if (problem) return <PosNotReady problem={problem} onRetry={retry} />;
  if (!start) return <AppLoading />;
  if (!outletId || branch)
    return (
      <main className="min-h-dvh bg-page dark:bg-zinc-950">
        <BranchSheet
          start={start}
          now={outletId}
          onPick={(id) => {
            choose(id);
            setBranch(false);
          }}
          onClose={() => (outletId ? setBranch(false) : router.push("/"))}
        />
      </main>
    );
  return <Plan key={outletId} outletId={outletId} name={start.outlets.length > 1 ? (start.outlets.find((o) => o.id === outletId)?.name ?? "") : ""} onBranch={start.outlets.length > 1 ? () => setBranch(true) : undefined} />;
}

function Plan({ outletId, name, onBranch }: { outletId: number; name: string; onBranch?: () => void }) {
  const toast = useToast();
  const router = useRouter();
  const [floors, setFloors] = useState<PosFloor[] | null>(null);
  const [saved, setSaved] = useState("");
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  const [at, setAt] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const map = useRef<HTMLDivElement>(null);
  const drag = useRef<{ i: number; x: number; y: number; dx: number; dy: number } | null>(null);

  useEffect(() => {
    let live = true;
    pos
      .plan(outletId)
      .then((p) => {
        if (!live) return;
        const list = p.floors.length ? p.floors : [{ name: "Inside", tables: [] }];
        setFloors(list);
        setSaved(JSON.stringify(list));
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [outletId, turn]);

  const dirty = !!floors && JSON.stringify(floors) !== saved;
  const clean = useRef(true);
  useEffect(() => {
    clean.current = !dirty;
  }, [dirty]);
  useUnsavedChangesGuard(clean);
  if (failed && !floors) return <PosNotReady problem="failed" onRetry={() => setTurn((t) => t + 1)} />;
  if (!floors) return <AppLoading />;
  const floor = floors[Math.min(at, floors.length - 1)];
  const index = floors.indexOf(floor);
  const table = picked === null ? null : (floor.tables[picked] ?? null);
  const rows = Math.min(PLAN_HEIGHT, planRows(floor.tables, 8) + 2);
  const wrong = planProblem(floors);

  const put = (tables: PosTable[]) => setFloors(floors.map((f, i) => (i === index ? { ...f, tables } : f)));
  // A change that would push a table over another one, or out of the room, does not happen.
  const change = (i: number, next: Partial<PosTable>) => {
    const t = { ...floor.tables[i], ...next };
    if (!fits(t, floor.tables.filter((_, k) => k !== i))) return false;
    put(floor.tables.map((o, k) => (k === i ? t : o)));
    return true;
  };
  const resize = (i: number, next: Partial<PosTable>) => {
    if (!change(i, next)) toast("There is no room for that here. Move the table first.", "error");
  };
  function add(like?: PosTable) {
    const size = like ?? { w: 2, h: 2, seats: 4, shape: "square" as const };
    const place = freePlace(size, floor.tables);
    if (!place) return toast("This room is full. Add another room.", "error");
    put([...floor.tables, { name: nextName(floors!), seats: size.seats, shape: size.shape, ...place }]);
    setPicked(floor.tables.length);
  }
  async function room(rename: boolean) {
    const label = (await promptDialog({ title: rename ? "Name of this room" : "Add a room", message: "For example: Inside, Terrace, First floor", defaultValue: rename ? floor.name : "", confirmLabel: "Save" }))?.trim().slice(0, 40);
    if (!label) return;
    if (rename) return setFloors(floors!.map((f, i) => (i === index ? { ...f, name: label } : f)));
    setFloors([...floors!, { name: label, tables: [] }]);
    setAt(floors!.length);
    setPicked(null);
  }
  async function removeRoom() {
    if (floor.tables.length && !(await confirmDialog({ title: `Remove ${floor.name}?`, message: `Its ${floor.tables.length} tables go too. Finished sales stay as they are.`, confirmLabel: "Remove", destructive: true }))) return;
    const left = floors!.filter((f) => f !== floor);
    setFloors(left.length ? left : [{ name: "Inside", tables: [] }]);
    setAt(0);
    setPicked(null);
  }
  async function save() {
    setBusy(true);
    try {
      const p = await pos.savePlan({ outletId, floors: floors!.map((f) => ({ ...f, name: f.name.trim(), tables: f.tables.map((t) => ({ ...t, name: t.name.trim() })) })) });
      const list = p.floors.length ? p.floors : [{ name: "Inside", tables: [] }];
      setFloors(list);
      setSaved(JSON.stringify(list));
      setPicked(null);
      toast("Tables saved");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }
  async function leave() {
    if (dirty && !(await confirmDialog({ title: "Leave without saving?", message: "The changes to your tables are lost.", confirmLabel: "Leave", destructive: true }))) return;
    router.push("/pos");
  }

  const cell = () => (map.current?.clientWidth ?? 1) / PLAN_WIDTH;
  const nudge = (dx: number, dy: number) => table && change(picked!, { x: table.x + dx, y: table.y + dy });

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-page text-text-primary dark:bg-zinc-950 dark:text-zinc-50" data-testid="floor-editor">
      <header className="flex min-h-16 shrink-0 items-center gap-1 border-b border-border bg-white px-2 pt-[env(safe-area-inset-top)] dark:border-white/10 dark:bg-zinc-900">
        <RoundButton label="Back to the till" icon={ArrowLeft} onClick={() => void leave()} />
        <button type="button" disabled={!onBranch || dirty} onClick={onBranch} className="min-h-12 min-w-0 flex-1 truncate px-1 text-start enabled:cursor-pointer">
          <span className={`text-lg font-bold ${TITLE}`}>Tables{name && `, ${name}`}</span>
        </button>
        <button type="button" disabled={!dirty || busy || !!wrong} onClick={() => void save()} className="me-1 min-h-12 shrink-0 cursor-pointer rounded-[14px] bg-accent px-5 text-base font-bold text-white disabled:opacity-40">
          Save
        </button>
      </header>
      {wrong && (
        <p role="alert" className="shrink-0 bg-warning-bg px-4 py-2.5 text-[15px] font-semibold text-warning-text dark:bg-amber-950 dark:text-amber-200">
          {wrong}
        </p>
      )}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 flex-wrap items-center gap-2 p-3">
            {floors.map((f, i) => (
              <button key={i} type="button" aria-pressed={f === floor} onClick={() => { setAt(i); setPicked(null); }} className={`${CHOICE} ${chosen(f === floor)} shrink-0 px-4`}>
                {f.name}
              </button>
            ))}
            <RoundButton label={`Rename ${floor.name}`} icon={Pencil} onClick={() => void room(true)} />
            {(floors.length > 1 || floor.tables.length > 0) && <RoundButton label={`Remove ${floor.name}`} icon={Trash2} onClick={() => void removeRoom()} />}
            <button type="button" disabled={floors.length >= 12} onClick={() => void room(false)} className={`${CHOICE} ${chosen(false)} flex shrink-0 items-center gap-1.5 px-4`}>
              <Plus className="size-5" aria-hidden="true" />
              Room
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3" onClick={(e) => e.target === e.currentTarget && setPicked(null)}>
            <PlanMap
              ref={map}
              rows={rows}
              onClick={(e) => e.target === e.currentTarget && setPicked(null)}
              className="mx-auto max-w-[900px] rounded-[18px] border border-border bg-white bg-[radial-gradient(circle_at_center,var(--color-border)_1.5px,transparent_1.5px)] dark:border-white/10 dark:bg-zinc-900"
              style={{ backgroundSize: `${100 / (PLAN_WIDTH - 1)}% ${100 / (rows - 1)}%` }}
            >
              {floor.tables.map((t, i) => (
                <div key={t.id ?? `n${i}`} className="absolute p-[3px]" style={placeOf(t, rows)}>
                  <button
                    type="button"
                    aria-pressed={i === picked}
                    aria-label={`Table ${t.name}, ${t.seats} seats. Use the arrow keys to move it.`}
                    onPointerDown={(e) => {
                      setPicked(i);
                      // A finger that scrolls the page is not moving a table: a finger first
                      // picks the table, and then drags it.
                      if (e.pointerType === "touch" && i !== picked) return;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      drag.current = { i, x: t.x, y: t.y, dx: e.clientX, dy: e.clientY };
                    }}
                    onPointerMove={(e) => {
                      const d = drag.current;
                      if (!d || d.i !== i) return;
                      const flip = document.documentElement.dir === "rtl" ? -1 : 1;
                      const x = Math.min(PLAN_WIDTH - t.w, Math.max(0, d.x + Math.round((flip * (e.clientX - d.dx)) / cell())));
                      const y = Math.min(PLAN_HEIGHT - t.h, Math.max(0, d.y + Math.round((e.clientY - d.dy) / cell())));
                      if (x !== t.x || y !== t.y) change(i, { x, y });
                    }}
                    onPointerUp={() => (drag.current = null)}
                    onPointerCancel={() => (drag.current = null)}
                    onKeyDown={(e) => {
                      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
                      if (!step) return;
                      e.preventDefault();
                      change(i, { x: t.x + step[0], y: t.y + step[1] });
                    }}
                    onFocus={() => setPicked(i)}
                    className={`flex size-full cursor-grab select-none flex-col items-center justify-center overflow-hidden border-2 active:cursor-grabbing ${i === picked ? "touch-none border-accent bg-accent text-white" : "border-accent/50 bg-accent-tint text-accent-text dark:bg-accent/25 dark:text-brand-mint"} ${t.shape === "round" ? "rounded-full" : "rounded-[14px]"}`}
                  >
                    <span className="max-w-full truncate px-1 text-lg font-extrabold leading-tight md:text-xl">{t.name || "?"}</span>
                    <span className="flex items-center gap-1 text-xs font-medium tabular-nums md:text-sm">
                      <UsersRound className="size-3.5" aria-hidden="true" />
                      {t.seats}
                    </span>
                  </button>
                </div>
              ))}
            </PlanMap>
            {!floor.tables.length && <p className={`px-6 py-5 text-center text-base ${SOFT}`}>Add your first table, then drag it to where it stands.</p>}
          </div>
        </div>
        <aside className="shrink-0 border-border bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 max-lg:max-h-[46dvh] max-lg:overflow-y-auto max-lg:border-t lg:w-[340px] lg:border-s dark:border-white/10 dark:bg-zinc-900" aria-label="Table">
          {table ? (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input aria-label="Name or number" value={table.name} maxLength={12} onChange={(e) => put(floor.tables.map((o, k) => (k === picked ? { ...o, name: e.target.value } : o)))} className={`${FIELD} min-w-0 flex-1 text-lg font-bold`} />
                <RoundButton label="One more like this" icon={Copy} onClick={() => add(table)} />
                <RoundButton label={`Remove table ${table.name}`} icon={Trash2} onClick={() => { put(floor.tables.filter((_, k) => k !== picked)); setPicked(null); }} />
              </div>
              <Count label="Seats" value={table.seats} min={1} max={100} onChange={(seats) => change(picked!, { seats })} />
              <div className="flex items-center justify-between gap-3">
                <span className={`text-base font-semibold ${TITLE}`}>Shape</span>
                <div className="flex gap-2">
                  {([["square", Square, "Straight"], ["round", Circle, "Round"]] as const).map(([shape, Icon, label]) => (
                    <button key={shape} type="button" aria-label={label} aria-pressed={table.shape === shape} onClick={() => change(picked!, { shape })} className={`${CHOICE} ${chosen(table.shape === shape)} flex w-14 items-center justify-center`}>
                      <Icon className="size-6" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
              <Count label="Width" value={table.w} min={2} max={PLAN_WIDTH} onChange={(w) => resize(picked!, { w })} />
              <Count label="Length" value={table.h} min={2} max={PLAN_WIDTH} onChange={(h) => resize(picked!, { h })} />
              <button type="button" role="switch" aria-checked={table.bookable !== false} onClick={() => change(picked!, { bookable: table.bookable === false })} className="flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 text-start">
                <span className={`text-base font-semibold ${TITLE}`}>Can be booked on the website</span>
                <span className={`flex h-8 w-14 shrink-0 items-center rounded-full p-1 transition-colors ${table.bookable !== false ? "justify-end bg-accent" : "justify-start bg-border dark:bg-white/20"}`} aria-hidden="true">
                  <span className="size-6 rounded-full bg-white" />
                </span>
              </button>
              <div className="flex items-center justify-between gap-3">
                <span className={`text-base font-semibold ${TITLE}`}>Move</span>
                <div className="flex gap-1">
                  <RoundButton label="Move to the start" icon={ArrowLeft} className="rtl:rotate-180" onClick={() => nudge(-1, 0)} />
                  <RoundButton label="Move up" icon={ArrowUp} onClick={() => nudge(0, -1)} />
                  <RoundButton label="Move down" icon={ArrowDown} onClick={() => nudge(0, 1)} />
                  <RoundButton label="Move to the end" icon={ArrowRight} className="rtl:rotate-180" onClick={() => nudge(1, 0)} />
                </div>
              </div>
              <button type="button" onClick={() => add()} className={PLAIN}>
                <Plus className="size-5" aria-hidden="true" />
                Add another table
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <button type="button" onClick={() => add()} className={MAIN}>
                <Plus className="size-6" aria-hidden="true" />
                Add a table
              </button>
              <p className={`text-[15px] ${SOFT}`}>Tap a table to change it, then drag it to its place.</p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function Count({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className={`text-base font-semibold ${TITLE}`}>{label}</span>
      <div className="flex items-center gap-1">
        <RoundButton label={`Less: ${label}`} icon={Minus} tone="tint" disabled={value <= min} onClick={() => onChange(value - 1)} />
        <span className={`min-w-12 text-center text-xl font-bold tabular-nums ${TITLE}`}>{value}</span>
        <RoundButton label={`More: ${label}`} icon={Plus} tone="tint" disabled={value >= max} onClick={() => onChange(value + 1)} />
      </div>
    </div>
  );
}
