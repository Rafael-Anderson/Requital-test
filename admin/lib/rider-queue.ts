// The phone app only: what a rider does is written down on the phone first and sent from
// there, in order. So it also counts with no signal, and it survives the app being closed.
// The server answers a repeat with what already happened, so nothing is ever done twice.
import { ApiError, rider } from "./api";
import { isNoAnswer, type RiderOrder } from "./rider";

interface Base {
  id: number;
  userId: number;
  // When the rider did it, on this phone's clock.
  at: number;
  // "#1042" or an area: what the rider knows it by.
  label: string;
}
export type NewStep =
  | { kind: "accept"; offerId: number }
  | { kind: "pickup"; stopId: number }
  | { kind: "photo"; stopId: number; photo: Blob }
  | { kind: "deliver"; stopId: number; cash?: { amount: string; currency: string } }
  | { kind: "fail"; stopId: number; reason: string };
export type Step = Base & NewStep;

export interface Notice {
  id: number;
  userId: number;
  good: boolean;
  title: string;
  text: string;
  // The delivery to open, for an accept that was confirmed.
  stopId?: number;
}

const NAME = "requital-rider";
type Store = "steps" | "notices";
let open: Promise<IDBDatabase> | null = null;
const db = () =>
  (open ??= new Promise<IDBDatabase>((done, fail) => {
    const ask = indexedDB.open(NAME, 1);
    ask.onupgradeneeded = () => {
      ask.result.createObjectStore("steps", { keyPath: "id", autoIncrement: true });
      ask.result.createObjectStore("notices", { keyPath: "id", autoIncrement: true });
    };
    ask.onsuccess = () => {
      ask.result.onclose = () => (open = null);
      done(ask.result);
    };
    ask.onerror = () => fail(ask.error ?? new Error("No storage"));
  }).catch((err) => {
    open = null;
    throw err;
  }));

// Resolves when it is really on the phone, not when it was handed over.
async function change<T>(store: Store, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const tx = (await db()).transaction(store, "readwrite", { durability: "strict" });
  const answer = work(tx.objectStore(store));
  return new Promise((done, fail) => {
    tx.oncomplete = () => done(answer?.result);
    tx.onerror = tx.onabort = () => fail(tx.error ?? new Error("Not saved"));
  });
}
async function mine<T extends { userId: number }>(store: Store, userId: number): Promise<T[]> {
  const ask = (await db()).transaction(store).objectStore(store).getAll() as IDBRequest<T[]>;
  return new Promise((done, fail) => {
    ask.onsuccess = () => done(ask.result.filter((x) => x.userId === userId));
    ask.onerror = () => fail(ask.error);
  });
}

export const savedSteps = (userId: number) => mine<Step>("steps", userId);
export const savedNotices = (userId: number) => mine<Notice>("notices", userId);
export async function saveStep(userId: number, label: string, step: NewStep): Promise<Step> {
  const row = { ...step, userId, label, at: Date.now() };
  const id = await change("steps", (s) => s.add(row) as IDBRequest<IDBValidKey>);
  return { ...row, id: Number(id) };
}
export const dropSteps = (ids: number[]) => change("steps", (s) => ids.forEach((id) => s.delete(id)));
export async function saveNotice(userId: number, notice: Omit<Notice, "id" | "userId">): Promise<Notice> {
  const row = { ...notice, userId };
  return { ...row, id: Number(await change("notices", (s) => s.add(row) as IDBRequest<IDBValidKey>)) };
}
export const dropNotice = (id: number) => change("notices", (s) => s.delete(id));
/** Signing out: nothing of this person stays on the phone. */
export async function forgetSteps(userId: number) {
  const [steps, notices] = await Promise.all([savedSteps(userId), savedNotices(userId)]);
  await dropSteps(steps.map((s) => s.id));
  await change("notices", (s) => notices.forEach((n) => s.delete(n.id)));
}

const LONGEST_AGO = 3 * 24 * 60 * 60;
const ago = (step: Step) => Math.min(LONGEST_AGO, Math.max(0, Math.round((Date.now() - step.at) / 1000)));

export const stopOf = (step: Step) => (step.kind === "accept" ? null : step.stopId);
/** Too many requests or a slow line is no answer either: the step waits. */
const mustWait = (err: unknown) => isNoAnswer(err) || (err instanceof ApiError && [401, 408, 429].includes(err.status));

export type Outcome =
  | { is: "sent"; stopId?: number | null; cashDiffers?: boolean }
  // server: it answered, but could not do it now. Other deliveries can still go.
  | { is: "waiting"; server?: boolean }
  | { is: "refused"; error: ApiError };

export async function sendStep(step: Step): Promise<Outcome> {
  try {
    switch (step.kind) {
      case "accept":
        return { is: "sent", stopId: (await rider.accept(step.offerId)).stopId };
      case "pickup":
        await rider.pickup(step.stopId);
        return { is: "sent" };
      case "photo":
        await rider.photo(step.stopId, new File([step.photo], "delivery.jpg", { type: step.photo.type || "image/jpeg" }));
        return { is: "sent" };
      case "deliver": {
        const answer = await rider.deliver(step.stopId, { ...(step.cash ? { cashCollected: step.cash.amount } : {}), agoSeconds: ago(step) });
        return { is: "sent", cashDiffers: answer?.cashDiffers === true };
      }
      case "fail":
        await rider.fail(step.stopId, step.reason, ago(step));
        return { is: "sent" };
    }
  } catch (err) {
    if (mustWait(err)) return { is: "waiting", server: err instanceof ApiError && err.status >= 500 };
    // The delivery is closed already. The step after this one tells how.
    if (step.kind === "photo" && err instanceof ApiError && err.code === "closed") return { is: "sent" };
    return { is: "refused", error: err as ApiError };
  }
}

const DONE = { accept: "accepted it", pickup: "picked it up", photo: "took the photo", deliver: "delivered it", fail: "could not deliver it" };
export const OFFER_OVER: Record<string, string> = {
  taken: "Already taken",
  cancelled: "The shop took it back",
  expired: "The time to accept is over",
};

const money = (step: Step) => (step.kind === "deliver" && step.cash && Number(step.cash.amount) > 0 ? ` You collected ${step.cash.currency} ${step.cash.amount}. Tell the shop, and keep it apart until they have it.` : "");

/** What the rider reads when the shop's side had moved on. `lost` is everything that was not saved. */
export function refusedNotice(step: Step, lost: Step[], error: ApiError): Omit<Notice, "id" | "userId"> {
  if (step.kind === "accept") {
    const why = (error.code && OFFER_OVER[error.code]) || (error.status === 404 ? OFFER_OVER.cancelled : error.message);
    return { good: false, title: `${step.label}: not yours`, text: `${why}. Your answer arrived too late.` };
  }
  const last = lost.at(-1) ?? step;
  const gone = error.status === 404 || ["closed", "order_not_deliverable"].includes(error.code ?? "");
  const why = gone ? "The shop had changed or closed this order before your phone could send it." : error.message.replace(/\.?$/, ".");
  return { good: false, title: `${step.label} was not saved`, text: `You ${DONE[last.kind]} with no signal. ${why} Call the shop.${lost.map(money).join("")}` };
}
export const cashNotice = (step: Step): Omit<Notice, "id" | "userId"> => ({
  good: false,
  title: `${step.label}: check the cash`,
  text: `This order was already closed with a different amount of cash.${money(step)}`,
});

/** The orders as the rider left them: what still waits on the phone counts here already. */
export function withSteps(orders: RiderOrder[], steps: Step[]): WaitingOrder[] {
  return orders.map((o) => {
    const own = steps.filter((s) => stopOf(s) === o.id);
    if (!own.length) return o;
    const closed = own.find((s) => s.kind === "deliver" || s.kind === "fail");
    return {
      ...o,
      waiting: own.length,
      pickedUp: o.pickedUp || own.some((s) => s.kind === "pickup"),
      proof: { ...o.proof, hasPhoto: o.proof.hasPhoto || own.some((s) => s.kind === "photo") },
      ...(closed ? { done: closed.kind === "fail" ? ("failed" as const) : ("delivered" as const) } : {}),
    };
  });
}
export type WaitingOrder = RiderOrder & {
  // Steps on this phone that the shop does not have yet.
  waiting?: number;
  done?: "delivered" | "failed";
};
