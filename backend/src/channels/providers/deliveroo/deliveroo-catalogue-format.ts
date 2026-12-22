import { htmlToPlainText } from '../../../common/plain-text';

// Deliveroo's catalogue format rules (no I/O). Source:
// https://api-docs.deliveroo.com/docs/catalogue-api-guidelines and the
// catalogue-upload-v1 schema in https://api-docs.deliveroo.com/reference/uploadurl
// (read 2026-12-22). Where the two differ the stricter limit is used.

export const NAME_MAX = 120;
export const DESCRIPTION_MAX = 1500;

// The tax rates Deliveroo accepts, per country it operates in.
const TAX_RATES: Record<string, readonly number[]> = {
  AE: [0, 5],
  BE: [0, 6, 12, 21],
  FR: [0, 2.1, 5.5, 10, 20],
  IE: [0, 9, 13.5, 23],
  IT: [0, 4, 5, 10, 22],
  KW: [0],
  SG: [0, 9],
  GB: [0, 5, 12.5, 20],
  QA: [0],
};
const COUNTRY_NAMES: Record<string, string> = {
  AE: 'the UAE',
  BE: 'Belgium',
  FR: 'France',
  IE: 'Ireland',
  IT: 'Italy',
  KW: 'Kuwait',
  SG: 'Singapore',
  GB: 'the UK',
  QA: 'Qatar',
};
// Currencies used by exactly one Deliveroo country, for a shop that never set
// its country.
const COUNTRY_BY_CURRENCY: Record<string, string> = {
  AED: 'AE',
  KWD: 'KW',
  QAR: 'QA',
  SGD: 'SG',
  GBP: 'GB',
};

export function catalogueCountry(
  countryCode: string | null | undefined,
  currency: string,
): string | null {
  return countryCode || COUNTRY_BY_CURRENCY[currency] || null;
}

export function deliverooSellsIn(country: string): boolean {
  return Object.hasOwn(TAX_RATES, country);
}

const pct = (n: number) => `${Number(n.toFixed(2))}%`;

// The product's own rate as Deliveroo writes it ("5.0"), or why it cannot be
// sent. A rate is never rounded or replaced by a neighbour.
export function taxRateFor(
  country: string,
  rate: string | number | null | undefined,
): { ok: true; value: string } | { ok: false; reason: string } {
  const n = rate === null || rate === undefined ? NaN : Number(rate);
  if (!Number.isFinite(n))
    return {
      ok: false,
      reason:
        'It has no tax rate. Give the product a tax class, or set a default one in Settings.',
    };
  const allowed = TAX_RATES[country] ?? [];
  if (allowed.includes(n)) return { ok: true, value: n.toFixed(1) };
  return {
    ok: false,
    reason: `Its tax rate is ${pct(n)}, but Deliveroo only accepts ${allowed
      .map(pct)
      .join(
        ' or ',
      )} in ${COUNTRY_NAMES[country] ?? country}. Change the product's tax class.`,
  };
}

// EAN-8, UPC-A, EAN-13 or GTIN-14 with a correct check digit, digits only.
export function validBarcode(code: string | null | undefined): string | null {
  const c = (code ?? '').replace(/[\s-]/g, '');
  if (!/^(\d{8}|\d{12,14})$/.test(c)) return null;
  let sum = 0;
  for (let i = 0; i < c.length - 1; i++)
    sum += Number(c[c.length - 2 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(c[c.length - 1]) ? c : null;
}

const cut = (s: string, max: number) => [...s].slice(0, max).join('').trim();

// "Roses - Red / Large". A long product name is shortened, never the option
// label that tells two items apart.
export function itemName(product: string, label: string | null): string | null {
  const base = product.replace(/\s+/g, ' ').trim();
  if ([...base].length < 2) return null;
  if (!label) return cut(base, NAME_MAX);
  const tail = ` - ${cut(label, 60)}`;
  return cut(base, NAME_MAX - [...tail].length) + tail;
}

export function itemDescription(html: string | null): string | null {
  const t = htmlToPlainText(html).replace(/\s+/g, ' ').trim();
  return t ? cut(t, DESCRIPTION_MAX) : null;
}
