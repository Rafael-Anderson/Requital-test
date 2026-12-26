import type { ShopperLanguage } from '../common/request-language';
import {
  isolate,
  layOut,
  say,
  slotText,
  withoutMarks,
} from '../common/shopper-text';
import { escapeHtml } from '../common/email';
import { formatMoney } from '../common/money-format';
import type { DraftSnapshot } from './draft-orders.service';

// The invoice a merchant emails for a custom order: the frozen lines and bill
// split, the delivery or pickup details, the shop's contact and a Pay button.
// Same outer layout as the other customer emails (order-notifications). Every
// value is escaped. No internal note, no staff name.
export function buildDraftInvoiceEmail(input: {
  shopName: string;
  shopEmail: string | null;
  shopPhone: string | null;
  payUrl: string;
  snapshot: DraftSnapshot;
  lang?: ShopperLanguage;
}): { subject: string; text: string; html: string } {
  const { bill, fulfilment: f } = input.snapshot;
  const lang = input.lang ?? 'en';
  const t = say(lang);
  const comma = lang === 'ar' ? '، ' : ', ';
  const money = (v: string | null) =>
    v === null
      ? ''
      : lang === 'ar'
        ? isolate(formatMoney(v, bill.currency))
        : formatMoney(v, bill.currency);
  const rows: [string, string][] = [[t('Subtotal'), money(bill.subtotal)]];
  if (Number(bill.discount.amount) > 0) {
    rows.push([
      bill.discount.code
        ? t('Discount ({code})', { code: bill.discount.code })
        : t('Discount'),
      `-${money(bill.discount.amount)}`,
    ]);
  }
  rows.push([
    f.orderType === 'pickup' ? t('Pickup') : t('Delivery'),
    Number(bill.deliveryFee ?? 0) > 0 ? money(bill.deliveryFee) : t('Free'),
  ]);
  if (bill.taxAmount !== null && Number(bill.taxAmount) > 0) {
    rows.push([
      bill.taxInclusive ? t('Includes tax') : t('Tax'),
      money(bill.taxAmount),
    ]);
  }
  const subject = withoutMarks(
    t('Your order from {shop}: {total}', {
      shop: input.shopName,
      total: money(bill.total),
    }),
  );
  const fulfilmentLines =
    f.orderType === 'pickup'
      ? [t('Pickup at {place}', { place: f.outletName })]
      : [
          t('Delivery to {address}', {
            address: [f.customerAddress, f.area, f.regionName]
              .filter(Boolean)
              .join(comma),
          }),
        ];
  if (f.deliveryDate) {
    fulfilmentLines.push(
      `${f.orderType === 'pickup' ? t('Pickup date') : t('Delivery date')}: ${lang === 'ar' ? isolate(f.deliveryDate) : f.deliveryDate}${f.deliveryTimeSlot ? `${comma}${slotText(f.deliveryTimeSlot, lang)}` : ''}`,
    );
  }
  if (f.receiverName)
    fulfilmentLines.push(
      `${t('Receiver')}: ${f.receiverName}${comma}${f.receiverPhone ?? ''}`,
    );
  if (f.receiverMessage)
    fulfilmentLines.push(`${t('Gift message')}: ${f.receiverMessage}`);
  if (f.customerNote) fulfilmentLines.push(`${t('Note')}: ${f.customerNote}`);
  const contact = [input.shopPhone, input.shopEmail]
    .filter(Boolean)
    .join(' · ');

  const text = [
    t('Hi {name},', { name: f.customerName }),
    '',
    t('{shop} prepared this order for you.', { shop: input.shopName }),
    '',
    ...bill.lines.map(
      (l) =>
        `${l.quantity} x ${l.name}${l.variantLabel ? ` (${l.variantLabel})` : ''}: ${money(l.lineTotal)}`,
    ),
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    `${t('Total')}: ${money(bill.total)}`,
    '',
    ...fulfilmentLines,
    '',
    `${t('Pay here')}: ${input.payUrl}`,
    ...(contact
      ? ['', t('Questions? Contact {shop}: {contact}', { shop: input.shopName, contact })]
      : []),
  ].join('\n');

  const cell = 'padding:6px 0;font-size:14px;color:#111111;';
  const html = layOut(lang, `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:32px 16px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
<tr><td style="background-color:#0d9488;height:60px;text-align:center;vertical-align:middle;"><span style="color:#ffffff;font-size:22px;font-weight:600;">${escapeHtml(input.shopName)}</span></td></tr>
<tr><td style="padding:40px;">
<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#111111;">${t('Hi {name},', { name: escapeHtml(f.customerName) })}</p>
<p style="margin:0 0 20px;font-size:15px;line-height:1.5;color:#111111;">${t('{shop} prepared this order for you.', { shop: escapeHtml(input.shopName) })}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${bill.lines
  .map(
    (l) =>
      `<tr><td style="${cell}">${l.quantity} x ${escapeHtml(l.name)}${l.variantLabel ? ` (${escapeHtml(l.variantLabel)})` : ''}</td><td style="${cell}text-align:right;">${escapeHtml(money(l.lineTotal))}</td></tr>`,
  )
  .join('\n')}
<tr><td colspan="2"><hr style="border:none;border-top:1px solid #e5e5e5;margin:8px 0;"></td></tr>
${rows
  .map(
    ([k, v]) =>
      `<tr><td style="${cell}color:#555555;">${escapeHtml(k)}</td><td style="${cell}text-align:right;">${escapeHtml(v)}</td></tr>`,
  )
  .join('\n')}
<tr><td style="${cell}font-weight:700;">${t('Total')}</td><td style="${cell}text-align:right;font-weight:700;">${escapeHtml(money(bill.total))}</td></tr>
</table>
<p style="margin:20px 0 0;font-size:14px;line-height:1.6;color:#333333;">${fulfilmentLines.map((l) => escapeHtml(l)).join('<br>')}</p>
<div style="margin:28px 0 0;text-align:center;"><a href="${escapeHtml(input.payUrl)}" style="display:inline-block;background-color:#0d9488;color:#ffffff;text-decoration:none;font-weight:600;font-size:16px;padding:12px 28px;border-radius:8px;">${t('Pay {amount}', { amount: escapeHtml(money(bill.total)) })}</a></div>
${contact ? `<p style="margin:24px 0 0;font-size:13px;color:#666666;">${t('Questions? Contact {shop}: {contact}', { shop: escapeHtml(input.shopName), contact: escapeHtml(contact) })}</p>` : ''}
</td></tr>
</table>
</td></tr></table>`);
  return { subject, text, html };
}
