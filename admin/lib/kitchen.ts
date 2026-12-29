// The kitchen screen's memory. What a cook marks shows at once and is sent when there is
// internet; until then the last orders stay on the screen.
import { ApiError, pos } from "./api";
import { orderSourceEntry } from "./order-sources";
import type { KitchenBoard, KitchenItem, KitchenTicket } from "./pos-types";
import { noAnswer, placeOf } from "./till";

type Mark = { is: "ready" | "back" | "seen"; ids: number[] };

/** What the server said, with the marks it does not know yet. */
export function withMarks(board: KitchenBoard, marks: Mark[]): KitchenBoard {
  if (!marks.length) return board;
  const one = (i: KitchenItem): KitchenItem => {
    let now = i;
    for (const m of marks) {
      if (!m.ids.includes(i.id) && !(m.is !== "seen" && i.parent !== null && m.ids.includes(i.parent))) continue;
      if (m.is === "seen") now = { ...now, changed: false, open: now.quantity > 0 && !now.readyAt };
      else if (now.quantity > 0) now = m.is === "ready" ? { ...now, readyAt: now.readyAt ?? board.now, changed: false, open: false } : { ...now, readyAt: null, open: true };
    }
    return now;
  };
  const all = [...board.tickets, ...board.recent].map((t) => ({ ...t, items: t.items.map(one).filter((i) => i.quantity > 0 || i.changed) }));
  const isOpen = (t: KitchenTicket) => t.items.some((i) => i.open);
  return {
    ...board,
    tickets: all.filter(isOpen).sort((a, b) => a.id - b.id),
    recent: all.filter((t) => t.items.length && !isOpen(t)),
  };
}

/** Everything a cook can do now: asked for, not ready, not taken off. */
export const toMake = (t: KitchenTicket) => t.items.filter((i) => i.open && i.calledAt && !i.readyAt && i.quantity > 0);

/** Since when it waits; null while its course was not called. */
export function waitingSince(t: KitchenTicket): string | null {
  return toMake(t).map((i) => i.calledAt!).sort()[0] ?? null;
}

export type Lateness = "ok" | "late" | "very";
export const lateness = (minutes: number, late: number): Lateness => (minutes >= late * 2 ? "very" : minutes >= late ? "late" : "ok");
export const minutesFrom = (at: string, now: number) => Math.max(0, Math.floor((now - new Date(at).getTime()) / 60_000));

/** Oldest first; what only waits for its course comes last. */
export function inOrder(tickets: KitchenTicket[]): KitchenTicket[] {
  const at = (t: KitchenTicket) => waitingSince(t) ?? (t.items.some((i) => i.changed) ? t.at : "~");
  return [...tickets].sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : a.id - b.id));
}

export function ticketTitle(t: KitchenTicket): string {
  if (t.tables.length) return `Table ${t.tables.map((x) => x.name).join(", ")}`;
  const source = t.source && t.source !== "pos" ? orderSourceEntry(t.source) : null;
  if (source) return `${source.label} ${t.number ?? ""}`.trim();
  return t.label || (t.number ? `Order ${t.number}` : "Takeaway");
}
export function ticketAbout(t: KitchenTicket): string {
  const named = ticketTitle(t);
  return [
    t.number && !named.endsWith(String(t.number)) ? `Order ${t.number}` : null,
    t.guests && t.tables.length ? `${t.guests} ${t.guests === 1 ? "guest" : "guests"}` : null,
    t.orderType === "pickup" ? "Pickup" : t.orderType ? "Delivery" : null,
    t.slot,
    t.staff,
  ]
    .filter(Boolean)
    .join(", ");
}

// What rings: an item that was just asked for, and a change to one the cook already had.
export const bells = (board: KitchenBoard) => board.tickets.flatMap((t) => t.items.flatMap((i) => (i.changed ? [`c${i.id}:${i.cancelled}:${i.note ?? ""}`] : i.open && i.calledAt && i.quantity > 0 ? [`i${i.id}`] : [])));

const POLL_MS = 4_000;

export interface KitchenState {
  board: KitchenBoard | null;
  marks: Mark[];
  offline: boolean;
  failed: string | null;
  // The clock of the server minus the clock of this device.
  ahead: number;
}

export class Kitchen {
  state: KitchenState = { board: null, marks: [], offline: false, failed: null, ahead: 0 };
  private readonly listeners = new Set<() => void>();
  private readonly place: string;
  private known: Set<string> | null = null;
  private busy = false;
  private again = false;
  private live = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private fresh: (tickets: KitchenTicket[]) => void = () => {};

  constructor(
    readonly outletId: number,
    readonly stationId: number | null,
    userId: number,
  ) {
    // Signing out removes everything that starts with requital-till.
    this.place = placeOf(`kitchen:${userId}:${outletId}:${stationId ?? "all"}`);
    try {
      const kept = JSON.parse(localStorage.getItem(this.place) ?? "null") as Pick<KitchenState, "board" | "marks" | "ahead"> | null;
      if (kept?.board && Date.now() - new Date(kept.board.now).getTime() < 12 * 3_600_000) this.state = { ...this.state, ...kept };
    } catch {
      // Asked again below.
    }
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };
  read = () => this.state;
  private set(next: Partial<KitchenState>) {
    this.state = { ...this.state, ...next };
    const { board, marks, ahead } = this.state;
    try {
      localStorage.setItem(this.place, JSON.stringify({ board, marks, ahead }));
    } catch {
      // It still works, it just forgets when the page is closed.
    }
    this.listeners.forEach((l) => l());
  }

  /** `fresh` gets the tickets with only what is new on them. */
  start(fresh: (tickets: KitchenTicket[]) => void) {
    this.fresh = fresh;
    this.live = true;
    this.timer = setInterval(() => void this.tick(), POLL_MS);
    window.addEventListener("online", this.wake);
    document.addEventListener("visibilitychange", this.wake);
    void this.tick();
  }
  stop() {
    this.live = false;
    if (this.timer) clearInterval(this.timer);
    window.removeEventListener("online", this.wake);
    document.removeEventListener("visibilitychange", this.wake);
  }
  wake = () => void this.tick();

  mark(is: Mark["is"], ids: number[]) {
    if (!ids.length) return;
    this.set({ marks: [...this.state.marks, { is, ids }] });
    void this.tick();
  }

  // Marks go out first and in order, then the list is read, so a mark never flickers back.
  async tick() {
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    try {
      const sending = this.state.marks;
      for (const m of sending) {
        try {
          await (m.is === "seen" ? pos.kitchenSeen(this.outletId, m.ids) : pos.kitchenReady(this.outletId, m.ids, m.is === "ready"));
        } catch (err) {
          // Refused for good: the list below shows what is true.
          if (noAnswer(err)) throw err;
        }
      }
      const board = await pos.kitchen(this.outletId, this.stationId);
      if (!this.live) return;
      this.ring(board);
      this.set({ board, marks: this.state.marks.slice(sending.length), offline: false, failed: null, ahead: new Date(board.now).getTime() - Date.now() });
    } catch (err) {
      if (this.live) this.set(noAnswer(err) ? { offline: true } : { failed: (err as ApiError).message });
    } finally {
      this.busy = false;
      if (this.again && this.live) {
        this.again = false;
        void this.tick();
      }
    }
  }

  private ring(board: KitchenBoard) {
    const now = bells(board);
    const { known } = this;
    // What was there when the screen was opened is not news.
    this.known = new Set([...(known ?? []), ...now]);
    if (!known) return;
    const news = new Set(now.filter((b) => !known.has(b)));
    if (!news.size) return;
    const only = board.tickets.map((t) => ({ ...t, items: t.items.filter((i) => bells({ ...board, tickets: [{ ...t, items: [i] }] }).some((b) => news.has(b))) }));
    this.fresh(only.filter((t) => t.items.length));
  }
}
