// One shop's Buying with something in every state: a price request with two answers, an
// order waiting for approval, one late, one part received, bills that say Pay, Wait and Look,
// a part payment, agreed prices and a template. Everything goes through the API.
type Call = <T = { id: number }>(path: string, method?: string, body?: unknown) => Promise<T>;
interface Lines {
  id: number;
  lines: { id: number }[];
}

const day = (add: number) => new Date(Date.now() + add * 86_400_000).toISOString().slice(0, 10);

export async function seedBuying(call: Call, at: { outletId: number; supplierId: number; roseId: number; ribbonId: number }) {
  const { outletId, supplierId, roseId, ribbonId } = at;
  await call('/buying/settings', 'PATCH', { approvalLimit: 20_000, overReceivePercent: 10 });
  const other = await call('/suppliers', 'POST', { name: 'Desert Bloom Trading', paymentTerms: 'Cash on delivery', leadTimeDays: 2, currency: 'AED' });
  await call(`/buying/suppliers/${supplierId}`, 'PATCH', { taxNumber: '100123456700003', countryCode: 'AE', address: 'Warehouse 12, Al Quoz Industrial Area 3, Dubai', paymentDays: 30, bankName: 'Emirates Test Bank', accountName: 'Royal Flora Holland Middle East Trading', iban: 'AE070331234567890123456' });
  await call(`/buying/suppliers/${other.id}`, 'PATCH', { paymentDays: 0 });

  const item = await call<{ units: { id: number }[] }>(`/buying/items/${roseId}/units`, 'POST', { name: 'Box', factor: 25 });
  const box = item.units[0].id;
  const price = (supplier: number, d: object) => call(`/buying/suppliers/${supplier}/prices`, 'POST', { currency: 'AED', ...d });
  await price(supplierId, { ingredientId: roseId, unitId: box, minQuantity: 1, price: 106.25, supplierSku: 'RHL-RED-70', leadTimeDays: 14 });
  await price(supplierId, { ingredientId: roseId, unitId: box, minQuantity: 10, price: 98.5, discountPercent: 2, supplierSku: 'RHL-RED-70', leadTimeDays: 14 });
  await price(supplierId, { ingredientId: ribbonId, minQuantity: 1, price: 1.1 });
  await price(other.id, { ingredientId: roseId, unitId: box, minQuantity: 1, price: 112, leadTimeDays: 2, validTo: day(60) });
  await call('/buying/notes', 'POST', { supplierId, kind: 'warn', text: 'Closed on Sundays. Call before 2 pm for the next day.' });

  const request = await call<Lines>('/buying/requests', 'POST', {
    outletId, answerBy: day(5), note: 'For the Eid week. Please confirm the stem length.', supplierIds: [supplierId, other.id],
    lines: [{ ingredientId: roseId, unitId: box, quantity: 40 }, { ingredientId: ribbonId, quantity: 200 }],
  });
  const [roses, ribbon] = request.lines;
  for (const id of [supplierId, other.id]) await call(`/buying/requests/${request.id}/suppliers/${id}/send`, 'POST', { how: 'print' });
  await call(`/buying/requests/${request.id}/suppliers/${supplierId}/answer`, 'PUT', { declined: false, currency: 'AED', leadTimeDays: 14, freight: 250, prices: [{ lineId: roses.id, price: 96 }, { lineId: ribbon.id, price: 1.2 }] });
  await call(`/buying/requests/${request.id}/suppliers/${other.id}/answer`, 'PUT', { declined: false, currency: 'AED', leadTimeDays: 2, note: 'Ribbon only in white', prices: [{ lineId: roses.id, price: 108 }, { lineId: ribbon.id, price: 0.95 }] });

  const order = (d: object) => call<Lines>('/purchase-orders', 'POST', { supplierId, outletId, ...d });
  const rose = (boxes: number, more: object = {}) => ({ ingredientId: roseId, unitId: box, quantity: boxes, unitPrice: 98.5, taxRate: 5, ...more });
  const send = (id: number) => call(`/buying/orders/${id}/send`, 'POST', { how: 'print' });
  const receive = (o: Lines, amounts: number[]) =>
    call(`/purchase-orders/${o.id}/receive`, 'POST', { deliveryNoteRef: 'DN-4471', idempotencyKey: `seed-${o.id}`, lines: o.lines.flatMap((l, i) => (amounts[i] ? [{ lineId: l.id, quantity: amounts[i] }] : [])) });
  const bill = async (d: object) => {
    const b = await call('/buying/bills', 'POST', { supplierId, kind: 'bill', billDate: day(-3), currency: 'AED', ...d });
    return b.id;
  };
  const line = (o: Lines, i: number, quantity: number, unitPrice: number, description = 'Red roses 70 cm') => ({ poLineId: o.lines[i].id, description, quantity, unitPrice, taxKind: 'standard', taxRate: 5 });

  // Received in full, billed as agreed, part paid.
  const good = await order({ expectedAt: day(-5), lines: [rose(8, { discountPercent: 2 }), { ingredientId: ribbonId, quantity: 100, unitPrice: 1.1, taxRate: 5 }] });
  await send(good.id);
  await receive(good, [200, 100]);
  await call(`/buying/orders/${good.id}/costs`, 'POST', { kind: 'freight', label: 'Airport to shop', amount: 120, splitBy: 'value' });
  const paidBill = await bill({ supplierNumber: 'RF-2291', lines: [line(good, 0, 8, 96.53), line(good, 1, 100, 1.1, 'Satin ribbon')] });
  await call(`/buying/bills/${paidBill}/confirm`, 'POST', {});
  await call('/buying/payments', 'POST', { clientKey: `buying-seed-${paidBill}`, paidOn: day(-1), method: 'bank', reference: 'TT 88120', parts: [{ billId: paidBill, amount: 400 }] });

  // Came short, and the bill asks for all of it at a higher price.
  const short = await order({ expectedAt: day(-2), lines: [rose(20)] });
  await send(short.id);
  await receive(short, [450]);
  const look = await bill({ supplierNumber: 'RF-2304', lines: [line(short, 0, 20, 105)] });
  await call(`/buying/bills/${look}/confirm`, 'POST', {});
  await call('/buying/complaints', 'POST', { supplierId, poId: short.id, text: 'Two boxes were wilted on arrival.' }).catch(() => undefined);

  await send((await order({ expectedAt: day(-4), lines: [rose(4)] })).id);
  const big = await order({ expectedAt: day(9), lines: [rose(250)] });
  await call(`/buying/orders/${big.id}/ask-approval`, 'POST', { note: 'Mother\'s Day' });

  const rent = await call('/buying/bills', 'POST', { supplierId: other.id, kind: 'bill', supplierNumber: 'DEC-RENT', billDate: day(-10), dueDate: day(-2), currency: 'AED', outletId, lines: [{ category: 'rent', description: 'Cold room, December', quantity: 1, unitPrice: 12_500, taxKind: 'standard', taxRate: 5 }] });
  await call(`/buying/bills/${rent.id}/confirm`, 'POST', {});
  await call('/buying/bills', 'POST', { supplierId: other.id, kind: 'bill', supplierNumber: 'INV-77', billDate: day(0), currency: 'AED', outletId, lines: [{ category: 'packaging', description: 'Kraft paper and boxes', quantity: 3, unitPrice: 84, taxKind: 'standard', taxRate: 5 }] });
  const credit = await call('/buying/bills', 'POST', { supplierId, kind: 'credit', supplierNumber: 'CN-12', billDate: day(-1), currency: 'AED', outletId, lines: [{ ingredientId: roseId, description: 'Wilted roses', quantity: 50, unitPrice: 3.94, taxKind: 'standard', taxRate: 5 }] });
  await call(`/buying/bills/${credit.id}/confirm`, 'POST', {});

  await call('/buying/agreements', 'POST', { supplierId, title: 'Roses for the season', currency: 'AED', startsOn: day(-10), endsOn: day(120), lines: [{ ingredientId: roseId, unitId: box, quantity: 400, price: 92 }] });
  await call('/buying/templates', 'POST', { supplierId, name: 'Monday flowers', lines: [{ ingredientId: roseId, unitId: box, quantity: 6 }, { ingredientId: ribbonId, quantity: 50 }] });
  const draftBill = await bill({ supplierNumber: 'RF-2311', outletId, lines: [{ ingredientId: roseId, description: 'Red roses 70 cm', quantity: 100, unitPrice: 4, taxKind: 'standard', taxRate: 5 }] });
  // A request nobody has answered yet: only that kind can be changed.
  const open = await call('/buying/requests', 'POST', { outletId, answerBy: day(3), supplierIds: [other.id], lines: [{ ingredientId: ribbonId, quantity: 300 }] });
  return { priceRequest: open.id, priceRequestAnswered: request.id, supplierBill: draftBill, supplierBillLook: look, supplierBillPaid: paidBill, buyingOrder: good.id, buyingOrderShort: short.id, buyingOrderBig: big.id };
}
