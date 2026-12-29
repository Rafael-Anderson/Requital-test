import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, pos } from "./api";
import { bells, inOrder, Kitchen, lateness, ticketAbout, ticketTitle, toMake, waitingSince, withMarks } from "./kitchen";
import { kitchenHtml } from "./pos-receipt";
import type { KitchenBoard, KitchenItem, KitchenTicket } from "./pos-types";

const item = (id: number, over: Partial<KitchenItem> = {}): KitchenItem => ({ id, stationId: 1, parent: null, with: null, name: `Item ${id}`, variantLabel: null, note: null, course: null, quantity: 1, cancelled: 0, calledAt: "2026-12-28T10:00:00.000Z", readyAt: null, servedAt: null, changed: false, open: true, ...over });
const ticket = (id: number, items: KitchenItem[], over: Partial<KitchenTicket> = {}): KitchenTicket => ({ id, at: "2026-12-28T10:00:00.000Z", tables: [{ id: 1, name: "4" }], atTable: true, label: null, guests: 2, staff: "Lina", number: null, source: null, slot: null, orderType: null, note: null, items, ...over });
// The time is the real one: the screen forgets a list older than twelve hours.
const board = (tickets: KitchenTicket[], recent: KitchenTicket[] = []): KitchenBoard => ({ now: new Date().toISOString(), lateMinutes: 15, stations: [{ id: 1, name: "Kitchen" }], tickets, recent });

describe("what a cook marks", () => {
  it("a menu takes its chosen dishes with it, and the ticket moves to finished and back", () => {
    const now = board([ticket(1, [item(1), item(2, { parent: 1 }), item(3)])]);
    const one = withMarks(now, [{ is: "ready", ids: [1] }]);
    expect(one.tickets[0].items.map((i) => !!i.readyAt)).toEqual([true, true, false]);
    const all = withMarks(now, [{ is: "ready", ids: [1, 3] }]);
    expect([all.tickets.length, all.recent.length]).toEqual([0, 1]);
    const back = withMarks(now, [{ is: "ready", ids: [1, 3] }, { is: "back", ids: [3] }]);
    expect(toMake(back.tickets[0]).map((i) => i.id)).toEqual([3]);
  });
  it("an item that was taken off stays until it is seen, and cannot be made ready", () => {
    const now = board([ticket(1, [item(1, { quantity: 0, cancelled: 2, changed: true })])]);
    expect(withMarks(now, [{ is: "ready", ids: [1] }]).tickets).toHaveLength(1);
    expect(withMarks(now, [{ is: "seen", ids: [1] }]).tickets).toHaveLength(0);
  });
});

it("puts the longest wait first and what waits for its course last", () => {
  const late = ticket(3, [item(1, { calledAt: "2026-12-28T09:00:00.000Z" })]);
  const later = ticket(1, [item(2, { calledAt: null, course: 2 })]);
  const now = ticket(2, [item(3)]);
  expect(inOrder([later, now, late]).map((t) => t.id)).toEqual([3, 2, 1]);
  expect(waitingSince(later)).toBeNull();
  expect([14, 15, 29, 30].map((m) => lateness(m, 15))).toEqual(["ok", "late", "late", "very"]);
});

it("names a ticket the way staff call it", () => {
  expect(ticketTitle(ticket(1, []))).toBe("Table 4");
  const app = ticket(1, [], { tables: [], atTable: false, source: "talabat", number: 1042, staff: null, guests: null, orderType: "delivery" });
  expect([ticketTitle(app), ticketAbout(app)]).toEqual(["Talabat 1042", "Delivery"]);
  expect(ticketTitle(ticket(1, [], { tables: [], number: 7, source: "pos" }))).toBe("Order 7");
  expect(ticketTitle(ticket(1, [], { tables: [], label: "Sara" }))).toBe("Sara");
});

it("prints no price and escapes what people typed", () => {
  const html = kitchenHtml([ticket(1, [item(1, { note: "<b>no onion</b>", quantity: 3 }), item(2, { quantity: 0, cancelled: 1, changed: true })])], "Bar");
  expect(html).toContain("3 x Item 1");
  expect(html).toContain("&lt;b&gt;no onion");
  expect(html).toContain("TAKEN OFF");
});

describe("the screen", () => {
  const read = vi.spyOn(pos, "kitchen");
  const ready = vi.spyOn(pos, "kitchenReady");
  let kitchen: Kitchen;
  const rung = vi.fn();
  beforeEach(() => {
    localStorage.clear();
    read.mockReset();
    ready.mockReset().mockResolvedValue({ ok: true });
    rung.mockReset();
    kitchen = new Kitchen(1, null, 9);
  });
  afterEach(() => kitchen.stop());
  const loaded = () => vi.waitFor(() => expect(kitchen.state.board).not.toBeNull());

  it("rings once for what is new, never for what was there when it was opened", async () => {
    read.mockResolvedValue(board([ticket(1, [item(1)])]));
    kitchen.start(rung);
    await loaded();
    await kitchen.tick();
    expect(rung).not.toHaveBeenCalled();
    read.mockResolvedValue(board([ticket(1, [item(1), item(2)]), ticket(2, [item(3, { calledAt: null })])]));
    await kitchen.tick();
    await kitchen.tick();
    expect(rung).toHaveBeenCalledTimes(1);
    expect(rung.mock.calls[0][0].map((t: KitchenTicket) => t.items.map((i) => i.id))).toEqual([[2]]);
    // Its course is called: now it rings.
    read.mockResolvedValue(board([ticket(2, [item(3)])]));
    await kitchen.tick();
    expect(rung).toHaveBeenCalledTimes(2);
  });

  it("keeps the orders and the marks while there is no internet, also after a reload, and sends them once", async () => {
    read.mockResolvedValue(board([ticket(1, [item(1)]), ticket(2, [item(2)])]));
    kitchen.start(rung);
    await loaded();
    read.mockRejectedValue(new TypeError("offline"));
    ready.mockRejectedValue(new TypeError("offline"));
    kitchen.mark("ready", [1]);
    await vi.waitFor(() => expect(kitchen.state.offline).toBe(true));
    kitchen.stop();
    kitchen = new Kitchen(1, null, 9);
    expect(withMarks(kitchen.state.board!, kitchen.state.marks).tickets.map((t) => t.id)).toEqual([2]);
    ready.mockReset().mockResolvedValue({ ok: true });
    read.mockResolvedValue({ ...board([ticket(2, [item(2)])]) });
    kitchen.start(rung);
    await vi.waitFor(() => expect(kitchen.state.marks).toEqual([]));
    expect(ready.mock.calls).toEqual([[1, [1], true]]);
  });

  it("a mark the server refuses is dropped, the list says what is true", async () => {
    read.mockResolvedValue(board([ticket(1, [item(1)])]));
    kitchen.start(rung);
    await loaded();
    ready.mockRejectedValue(new ApiError("No", 404));
    kitchen.mark("ready", [1]);
    await vi.waitFor(() => expect(kitchen.state.marks).toEqual([]));
    expect(kitchen.state.offline).toBe(false);
  });
});

it("a change rings again only when it changes again", () => {
  const a = bells(board([ticket(1, [item(1, { changed: true, cancelled: 1 })])]));
  expect(bells(board([ticket(1, [item(1, { changed: true, cancelled: 2 })])]))).not.toEqual(a);
});
