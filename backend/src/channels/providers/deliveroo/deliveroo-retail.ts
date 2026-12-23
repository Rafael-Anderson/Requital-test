import { createHash } from 'crypto';
import { hmacSha256Hex, safeEqualHex } from '../../hmac';
import type { CatalogueWarning } from './deliveroo-catalogue-problems';
import { orderOf } from './deliveroo-order.mapper';

// Pure helpers for the Deliveroo Retail Platform Suite (no I/O). Sources are in
// docs/integrations/deliveroo-retail.md.

export const DELIVEROO_EVENT_KINDS = ['riders', 'menu', 'catalogue'] as const;
export type DeliverooEventKind = (typeof DELIVEROO_EVENT_KINDS)[number];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 191): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
const idStr = (v: unknown): string | null =>
  typeof v === 'number' && Number.isSafeInteger(v)
    ? String(v)
    : typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/.test(v)
      ? v
      : null;

const GUID_RE = /^[A-Za-z0-9-]{1,128}$/;
const SIG_RE = /^[0-9a-f]{64}$/i;

function header(
  h: Record<string, string | string[] | undefined>,
  name: string,
): string | null {
  const v = h[name];
  return typeof v === 'string' && v.length > 0 ? v : null;
}

// What is wrong with a call's two signing headers, for our own records. Null when
// they are there and well formed. Must agree with the checks that refuse.
export function signingHeaderProblem(
  headers: Record<string, string | string[] | undefined>,
  guidRe: RegExp = GUID_RE,
): 'missing_signature' | 'missing_sequence' | 'bad_signature_format' | null {
  const guid = header(headers, 'x-deliveroo-sequence-guid');
  const sig = header(headers, 'x-deliveroo-hmac-sha256');
  if (!sig) return 'missing_signature';
  if (!guid) return 'missing_sequence';
  return guidRe.test(guid) && SIG_RE.test(sig) ? null : 'bad_signature_format';
}

// Securing Webhooks (VERIFIED): HMAC-SHA256, hex, keyed by the webhook secret,
// over `<X-Deliveroo-Sequence-Guid> + " " + <raw body bytes>` (a single space for
// every webhook but the legacy POS new_order / cancel_order). Constant time.
// Returns the delivery id (guid plus a body hash) or null.
export function verifyDeliverooSignature(
  rawBody: Buffer,
  headers: Record<string, string | string[] | undefined>,
  secret: string | null,
): string | null {
  if (!secret) return null;
  const guid = header(headers, 'x-deliveroo-sequence-guid');
  const sig = header(headers, 'x-deliveroo-hmac-sha256');
  if (!guid || !GUID_RE.test(guid) || !sig || !SIG_RE.test(sig)) return null;
  const expected = hmacSha256Hex(
    secret,
    Buffer.concat([Buffer.from(`${guid} `, 'utf8'), rawBody]),
  );
  if (!safeEqualHex(expected, sig.toLowerCase())) return null;
  const bodyHash = createHash('sha256')
    .update(rawBody)
    .digest('hex')
    .slice(0, 32);
  return `${guid}:${bodyHash}`;
}

// What Requital keeps of a Picking order: Deliveroo's item ids (needed to
// remove or substitute an item), our PLU, quantity and name. No customer data.
export interface PickingOrderInfo {
  externalOrderId: string;
  displayId: string | null;
  status: string | null;
  remakeParentId: string | null;
  // STANDARD or JUST_IN_TIME (rider_assignment_flow).
  riderFlow: string | null;
  prepareFor: string | null;
  // Minutes granted by a "need more time" request (nmt_minutes_added).
  moreTimeMinutes: number | null;
  items: {
    id: string;
    plu: string | null;
    quantity: number;
    name: string;
    barcode: string | null;
  }[];
}

const isoOrNull = (v: unknown): string | null => {
  // JIT samples have no zone ("2025-11-19T10:32:22"); every other time is UTC.
  if (typeof v !== 'string') return null;
  const t = Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(v) ? v : `${v}Z`);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

export function pickingOrderInfo(payload: unknown): PickingOrderInfo | null {
  const o = orderOf(payload);
  if (!o) return null;
  const id = idStr(o.id);
  if (!id) return null;
  const items = (Array.isArray(o.items) ? o.items : [])
    .filter(isObj)
    .slice(0, 200)
    .map((i) => ({
      id: idStr(i.id) ?? '',
      plu: idStr(i.pos_item_id),
      quantity: Number.isSafeInteger(i.quantity) ? (i.quantity as number) : 0,
      name: str(i.name, 200) ?? 'Item',
      barcode: Array.isArray(i.barcodes) ? str(i.barcodes[0], 64) : null,
    }))
    .filter((i) => i.id && i.quantity > 0);
  const remake = isObj(o.remake_details)
    ? idStr(o.remake_details.parent_order_id)
    : null;
  return {
    externalOrderId: id,
    displayId: str(o.display_id, 64),
    status: str(o.status, 32)?.toLowerCase() ?? null,
    remakeParentId: remake,
    riderFlow: str(o.rider_assignment_flow, 16),
    prepareFor: isoOrNull(o.prepare_for),
    moreTimeMinutes: Number.isSafeInteger(o.nmt_minutes_added)
      ? (o.nmt_minutes_added as number)
      : null,
    items,
  };
}

// The minimal, customer-data-free summary kept of a rider / menu / catalogue
// webhook. Rider: Deliveroo documents three payload shapes (rider-webhook.md
// `riders.update_status`, rider-status-api.md and
// listen-to-rider-status-webhook.md `rider.status_update`); all are read. Only
// the rider's FIRST name is kept, never a phone number or location.
export interface EventSummary {
  eventType: string | null;
  orderId?: string | null;
  riderStatus?: string | null;
  riderFirstName?: string | null;
  // The earliest rider still on the way, and whether every rider has left with
  // the order.
  riderEta?: string | null;
  allCollected?: boolean;
  at?: string | null;
  brandId?: string | null;
  uploadId?: string | null;
  status?: string | null;
  errors?: string[];
  warnings?: CatalogueWarning[];
}

function lastStatus(
  log: unknown,
): { status: string; at: string | null } | null {
  if (!Array.isArray(log)) return null;
  const entries = log
    .filter(isObj)
    .map((e) => ({ status: str(e.status, 48), at: str(e.at, 40) }))
    .filter((e): e is { status: string; at: string | null } => !!e.status);
  return entries.length ? entries[entries.length - 1] : null;
}

const RIDER_LEFT = 'rider_in_transit';

function riderStatusOf(r: Obj): string | null {
  if (typeof r.status === 'string') return str(r.status, 48);
  if (isObj(r.status) && str(r.status.status, 48))
    return str(r.status.status, 48);
  return lastStatus(r.status_log)?.status ?? null;
}

export function summarizeEvent(
  kind: DeliverooEventKind,
  payload: unknown,
): EventSummary {
  const p = isObj(payload) ? payload : {};
  const eventType = str(p.event, 64);
  const body = isObj(p.body) ? p.body : p;
  if (kind === 'riders') {
    const all = Array.isArray(body.riders) ? body.riders.filter(isObj) : [];
    // A rider who was taken off the order no longer counts.
    const active = all.filter((x) => riderStatusOf(x) !== 'rider_unassigned');
    const waiting = active.filter((x) => riderStatusOf(x) !== RIDER_LEFT);
    const eta = (x: Obj) => isoOrNull(x.estimated_arrival_time);
    // Several riders: the first one still to come (VERIFIED: "always use the
    // earliest estimated arrival time").
    const byEta = [...waiting].sort((a, b) =>
      (eta(a) ?? '9').localeCompare(eta(b) ?? '9'),
    );
    const r = byEta[0] ?? active[0] ?? all[0];
    let riderStatus: string | null = null;
    let at: string | null = null;
    if (r) {
      if (typeof r.status === 'string') riderStatus = str(r.status, 48);
      else if (isObj(r.status)) {
        riderStatus = str(r.status.status, 48);
        at = str(r.status.effective_at, 40);
      }
      const last = lastStatus(r.status_log);
      if (!riderStatus && last) {
        riderStatus = last.status;
        at = last.at;
      }
    } else if (Array.isArray(body.riders)) {
      riderStatus = 'unassigned';
    }
    const fullName = r
      ? (str(r.rider_name, 120) ?? str(r.full_name, 120))
      : null;
    return {
      eventType,
      orderId:
        idStr(body.order_id) ??
        idStr(body.external_ref_id) ??
        (isObj(body.order) ? idStr(body.order.id) : null),
      riderStatus,
      // Deliveroo hides its riders' names behind this one (VERIFIED).
      riderFirstName:
        fullName && fullName !== 'Deliveroo Rider'
          ? fullName.split(/\s+/)[0].slice(0, 64)
          : null,
      riderEta: byEta[0] ? eta(byEta[0]) : null,
      allCollected: active.length > 0 && waiting.length === 0,
      at,
    };
  }
  if (kind === 'menu') {
    const r = isObj(body.menu_upload_result) ? body.menu_upload_result : body;
    return {
      eventType,
      brandId: idStr(r.brand_id),
      status:
        typeof r.http_status === 'number'
          ? String(r.http_status)
          : str(r.status, 32),
      errors: isObj(r.errors)
        ? [str(JSON.stringify(r.errors), 300)].filter((x): x is string => !!x)
        : [],
    };
  }
  // catalogue: catalogue_upload / update_catalogue_listing / update_catalogue_prices.
  // One message holds the whole nested validation result, so it is kept long
  // (the webhook body itself is capped at 100 KB).
  const errors = Array.isArray(body.error_messages)
    ? body.error_messages
        .map((m) => str(typeof m === 'string' ? m : JSON.stringify(m), 20_000))
        .filter((x): x is string => !!x)
        .slice(0, 20)
    : [];
  const warnings = (Array.isArray(body.warnings) ? body.warnings : [])
    .slice(0, 100)
    .map((w) =>
      isObj(w)
        ? {
            type: str(w.warning_type, 48),
            value: str(w.value, 500),
            message: str(w.message, 200),
          }
        : { type: null, value: null, message: str(w, 200) },
    );
  return {
    eventType,
    brandId: idStr(body.brand_id),
    uploadId:
      idStr(body.upload_id) ??
      idStr(body.update_catalogue_listing_id) ??
      idStr(body.update_catalogue_prices_id),
    status: str(body.status, 32),
    errors,
    ...(warnings.length ? { warnings } : {}),
  };
}

// Catalogue item ids: stable, <= 50 characters (VERIFIED guideline), and the
// same string as the PLU so a Picking order's pos_item_id maps straight back.
export function catalogueItemId(productId: number, variantId: number | null) {
  return variantId ? `rq-${productId}-${variantId}` : `rq-${productId}`;
}

// Values already in Deliveroo's format (deliveroo-catalogue-format.ts).
export interface CatalogueItemInput {
  productId: number;
  variantId: number | null;
  name: string;
  description: string | null;
  priceMinor: number;
  taxRate: string;
  barcode: string | null;
  // Absolute https URL of a 1920x1080 JPEG.
  image: string | null;
}

// Letters, digits and underscores only (VERIFIED live: a hyphen is refused).
export function catalogueIdFor(shopId: number): string {
  return `requital_${shopId}`;
}

// The catalogue-upload-v1 document (VERIFIED against the PartnerCatalogue
// schema of the uploadurl reference). One item category and one group hold every
// item (the "aisles" experience needs both); richer categories are a follow-up.
export function buildCatalogueDocument(
  catalogueId: string,
  heroImageUrl: string,
  items: CatalogueItemInput[],
) {
  const ids = items.map((i) => catalogueItemId(i.productId, i.variantId));
  return {
    version: 'catalogue-upload-v1',
    catalogue: {
      id: catalogueId,
      hero_image: { url: heroImageUrl },
      items: items.map((i, n) => ({
        id: ids[n],
        plu: ids[n],
        name: { en: i.name },
        ...(i.description ? { description: { en: i.description } } : {}),
        ...(i.barcode ? { barcodes: [i.barcode] } : {}),
        ...(i.image
          ? { media: [{ media_type: 'main_image', media_url: i.image }] }
          : {}),
        price_info: { price: i.priceMinor },
        tax_rate: i.taxRate,
        is_eligible_as_replacement: true,
        is_eligible_for_substitution: true,
      })),
      experience: 'aisles',
      categories: {
        item_categories: [
          {
            id: 'all_items',
            name: { en: 'All products' },
            description: { en: 'All products' },
            item_ids: ids,
          },
        ],
        groups: [
          {
            id: 'shop',
            name: { en: 'Shop' },
            description: { en: 'Shop' },
            item_category_ids: ['all_items'],
          },
        ],
      },
    },
  };
}

// The unavailabilities-v1 body (VERIFIED: updateunavailabilities reference).
export function unavailabilitiesBody(availability: Map<string, boolean>): Obj {
  return {
    version: 'unavailabilities-v1',
    reset_all_item_availabilities: false,
    item_unavailabilities: [...availability.entries()].map(([id, ok]) => ({
      item_id: id,
      status: ok ? 'available' : 'unavailable',
    })),
  };
}

export function stableHash(v: unknown): string {
  return createHash('sha256').update(JSON.stringify(v)).digest('hex');
}

// The public webhook paths Requital exposes for one environment.
export function webhookPaths(env: 'sandbox' | 'production') {
  const base = `/channels/deliveroo/${env}`;
  return {
    picking: `${base}/picking`,
    orders: `${base}/orders`,
    riders: `${base}/riders`,
    menu: `${base}/menu`,
    catalogue: `${base}/catalogue`,
  };
}
