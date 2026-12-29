// An order that should be paid online and is not: the server refuses to have it prepared
// or handed over (code "order_unpaid"). Every place that moves an order comes through
// here, so the question is the same everywhere: go on without the money, and why?
export const ORDER_UNPAID = "order_unpaid";

interface Refusal {
  code?: string;
  message?: string;
  details?: unknown;
}

const MIN_REASON = 3;
const MAX_REASON = 300;

async function askWhy(what: string): Promise<string | null> {
  const { promptDialog } = await import("./dialogs");
  let hint = "";
  for (;;) {
    const answer = await promptDialog({
      title: "Not paid yet",
      message: `${what} Go on only if you know the money is coming or you got it another way. ${hint || "Your reason goes in the activity log."}`,
      placeholder: "For example: paid by bank transfer",
      confirmLabel: "Go on without payment",
    });
    if (answer === null) return null;
    const reason = answer.trim().slice(0, MAX_REASON);
    if (reason.length >= MIN_REASON) return reason;
    hint = "Type a reason to go on.";
  }
}

type Allow = (orderIds: number[], reason: string) => Promise<unknown>;

// Does the work; when it is refused for a missing payment, asks and does it again.
export async function withUnpaidCheck<T>(work: () => Promise<T>, allow: Allow): Promise<T> {
  try {
    return await work();
  } catch (err) {
    const refusal = err as Refusal;
    if (refusal?.code !== ORDER_UNPAID || !Array.isArray(refusal.details)) throw err;
    const reason = await askWhy(`${refusal.message}.`);
    if (!reason) throw err;
    await allow(
      refusal.details.map((d: { orderId: number }) => d.orderId),
      reason,
    );
    return work();
  }
}

interface BulkAnswer {
  results: { orderId?: number; success: boolean; error?: string; code?: string }[];
  succeeded: number;
}

// Many orders at once: the ones that were refused are asked about together.
export async function withUnpaidCheckBulk<T extends BulkAnswer>(
  work: (orderIds: number[]) => Promise<T>,
  orderIds: number[],
  allow: Allow,
): Promise<T> {
  const first = await work(orderIds);
  const refused = first.results.filter((r) => r.code === ORDER_UNPAID && r.orderId !== undefined).map((r) => r.orderId!);
  if (!refused.length) return first;
  const reason = await askWhy(
    refused.length === 1 ? "One of these orders should be paid online and is not paid yet." : `${refused.length} of these orders should be paid online and are not paid yet.`,
  );
  if (!reason) return first;
  await allow(refused, reason);
  const again = await work(refused);
  return {
    ...first,
    results: [...first.results.filter((r) => !refused.includes(r.orderId!)), ...again.results],
    succeeded: first.succeeded + again.succeeded,
  };
}
