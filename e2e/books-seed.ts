// The books of one shop, started last month: what was there, costs of every kind, a payout,
// a wedding with a budget, a van, a loan, and things that wait for an answer. Everything
// goes through the API; the job of the backend puts it in the books.
type Call = <T = { id: number }>(path: string, method?: string, body?: unknown) => Promise<T>;

const day = (add: number) => new Date(Date.now() + add * 86_400_000).toISOString().slice(0, 10);
let n = 0;
const key = () => `seed-${Date.now()}-${++n}`;

export async function seedBooks(call: Call, at: { outletId: number; orderIds: number[] }) {
  const { outletId } = at;
  const startDate = day(-45);
  const opening = {
    startDate, bank: 84_250.5, tills: 1_000, safe: 2_500, card: 1_320, tax: 3_480.25, staff: 0, loans: 0, capital: 60_000,
    alsoOwedToYou: [{ name: 'Gulf Events LLC', amount: 2_750 }],
    onTheWay: [{ name: 'stripe', amount: 6_420.75 }, { name: 'deliveroo', amount: 1_980 }],
  };
  const { seen } = await call<{ seen: string }>('/books/start/preview', 'POST', opening);
  await call('/books/start', 'POST', { ...opening, seen });

  const wedding = await call('/books/labels', 'POST', { name: 'Al Mansoori wedding, Palm Jumeirah ballroom', budget: 4_000, startsOn: day(-12), endsOn: day(-10) });
  await call('/books/labels', 'POST', { name: 'Ramadan pop-up shop' });
  const [me] = await call<{ id: number }[]>('/auth/users');
  const cost = (d: object) => call('/books/expenses', 'POST', { clientKey: key(), taxKind: 'standard', taxRate: 5, paidWith: 'bank', outletId, ...d });
  const expense = await cost({ category: 'repairs', description: 'New compressor for the cold room', total: 2_310, spentOn: day(-4), paidTo: 'Cool Breeze Technical Services LLC', paidToTrn: '100123456700003', receiptNumber: 'INV-20931' });
  await cost({ category: 'marketing', description: 'Instagram ads for the weekend', total: 840, spentOn: day(-6), paidWith: 'card', taxKind: 'reverse' });
  await cost({ category: 'packaging', description: 'Ribbon and boxes for the tables', total: 1_260, spentOn: day(-11), labelId: wedding.id });
  await cost({ category: 'fuel', description: 'Fuel for the delivery car', total: 210, spentOn: day(-2), paidWith: 'staff', staffUserId: me.id });
  const wrong = await cost({ category: 'other', description: 'Typed twice by mistake', total: 99, spentOn: day(-3), paidWith: 'cash' });
  await call(`/books/expenses/${wrong.id}/take-back`, 'POST', { reason: 'Typed twice' });

  await call('/books/repeating', 'POST', { clientKey: key(), category: 'rent', description: 'Rent of the shop in Jumeirah Beach Residence', total: 12_600, taxKind: 'standard', taxRate: 5, paidWith: 'bank', outletId, everyMonths: 1, firstOn: day(-20) });
  await call('/books/repeating', 'POST', { clientKey: key(), category: 'phone', description: 'Internet', total: 399, taxKind: 'standard', taxRate: 5, paidWith: 'bank', everyMonths: 1, firstOn: day(9) });
  await call('/books/spread', 'POST', { clientKey: key(), category: 'licence', description: 'Trade licence for one year', total: 9_600, taxKind: 'none', paidWith: 'bank', paidOn: day(-40), firstMonth: day(-40).slice(0, 7), months: 12 });
  await call('/books/assets', 'POST', { clientKey: key(), name: 'Delivery van with cooling', boughtOn: day(-44), total: 84_000, taxKind: 'standard', taxRate: 5, paidWith: 'bank', months: 60, leftover: 20_000 });
  const loan = await call('/books/loans', 'POST', { clientKey: key(), lender: 'Emirates Test Bank', takenOn: day(-44), amount: 60_000, paidInto: 'bank' });
  await call(`/books/loans/${loan.id}/payments`, 'POST', { clientKey: key(), paidOn: day(-14), paidWith: 'bank', principal: 1_000, interest: 275 });
  await call('/books/moves', 'POST', { clientKey: key(), kind: 'payout', movedOn: day(-8), amount: 6_230, fee: 181.67, feeTax: 9.08, from: 'stripe', to: 'bank' });
  await call('/books/moves', 'POST', { clientKey: key(), kind: 'owner_out', movedOn: day(-5), amount: 3_000, from: 'bank', note: 'For January' });
  await call('/books/moves', 'POST', { clientKey: key(), kind: 'move', movedOn: day(-3), amount: 2_000, from: 'safe', to: 'bank' });
  for (const sourceId of at.orderIds) await call('/books/labels/link', 'POST', { source: 'order', sourceId, labelId: wedding.id });

  const { items } = await call<{ items: { id: number; role: string | null; category: string | null }[] }>('/books/accounts');
  const acc = (w: string) => items.find((a) => a.role === w || a.category === w)!.id;
  await call('/books/entries', 'POST', { clientKey: key(), day: day(-1), text: 'Wages of last month, paid by the accountant', lines: [{ accountId: acc('wages'), debit: 14_500 }, { accountId: acc('bank'), credit: 14_500 }] });
  await call('/books/rates', 'POST', { currency: 'USD', day: startDate, rate: 3.6725 });
  return { expense: expense.id };
}
