// One entry per queued operation. Keep payloads plain JSON-serializable data
// (no class instances, no Decimal/Date objects) since they round-trip
// through the `job.payload` JSON column.
export type JobType =
  | 'send_email'
  | 'send_merchant_whatsapp_alert'
  | 'process_slider_webhook'
  | 'compute_daily_rollup'
  | 'recompute_customer_metrics'
  | 'send_conversion_event'
  | 'import_copy_image'
  | 'delete_proof_photo'
  | 'loyalty_earn'
  | 'send_campaign_batch'
  | 'send_whatsapp_order_confirmation'
  | 'send_buying_paper'
  | 'send_company_paper';

export interface SendEmailJobPayload {
  to: string;
  subject: string;
  bodyText: string;
  fromName?: string;
  html?: string;
  // Set by JobsService.enqueue({ sensitive: true }); see job-payload-scrub.ts.
  sensitive?: boolean;
  scrubbed?: boolean;
}

// Platform-owned WhatsApp new-order alert to the merchant's own outlet
// (contrast the customer-facing send_email/customer WhatsApp channels) —
// see common/whatsapp.ts's sendPlatformWhatsAppAlertOrThrow.
export interface SendMerchantWhatsAppAlertJobPayload {
  // The outlet's E.164 number, or null when it has none: the alert then goes by
  // email to the shop owner (see send-merchant-whatsapp-alert.handler.ts).
  to: string | null;
  body: string;
  // 'driver' = a message to a driver (run link), never emailed to the owner.
  // Absent = a merchant alert.
  audience?: 'driver';
  // Optional: a marketplace order that is still waiting for item mappings has
  // no `order` row yet (the handler never reads it).
  orderId?: number;
  sensitive?: boolean;
  scrubbed?: boolean;
}

// Slider's webhook receiver (SliderWebhookController) enqueues one of these
// per delivery so it can respond 2xx immediately without doing the real
// DB/order work inline — see SliderWebhookJobHandler. shopId is included
// even though it's also the job's own column, since job handlers only ever
// receive the payload (see JobsWorkerService.registerHandler), not the row
// itself.
// providedToken carries whatever the shop's own optional webhook-token
// header check needs to compare against — resolved (and enforced) inside
// the handler, not the controller, so an invalid token still lands as a
// normal (silently-dropped, not retried) job rather than a DB read on the
// hot webhook-response path.
export interface ProcessSliderWebhookJobPayload {
  shopId: number;
  orderId: number;
  // The externaldelivery row the call matched (absent on jobs queued before
  // 2026-12, which are resolved by orderId + sliderOrderNumber instead).
  deliveryId?: number;
  // The sliderwebhookcall row, to record the final outcome on.
  callId?: number | null;
  sliderOrderNumber: number;
  status: string;
  trackingLink: string | null;
  estimatedDeliveryTime: string | number | null;
  driverInfo: {
    name?: string;
    phone_number?: string;
    latitude?: number;
    longitude?: number;
    vehicle?: string;
  } | null;
}

// ANL-1's nightly rollup, one job per shop per day. `date` is a local
// 'YYYY-MM-DD' key in the SHOP's timezone, not a UTC instant - a rollup is a
// question about a merchant's trading day, and the two disagree for four hours
// every day in Asia/Dubai.
//
// The idempotency key is derived from shopId + date (see
// AnalyticsRollupService.enqueueDay), so re-enqueueing a day that is already
// queued is a no-op at the job table's UNIQUE index. The handler is separately
// idempotent by delete-then-insert, so a RETRY of an already-partly-run job
// cannot double-count either - the two mechanisms guard different failures.
export interface ComputeDailyRollupJobPayload {
  shopId: number;
  date: string;
}

// Customer metrics are a whole-history snapshot rather than a daily series, so
// this recomputes a shop's set wholesale instead of taking a date.
export interface RecomputeCustomerMetricsJobPayload {
  shopId: number;
}

// MKT-4: one server-side conversion event (Meta Conversions API) for one order.
// Deliberately carries NO secret and NO personal data: the access token and the
// customer's contact details are resolved by the handler at send time, from the
// shop's encrypted config and the order row, so neither ever sits in the job
// table (or in a dead-letter view / error message). What IS captured here is the
// moment-of-event data - when it happened and what the order was worth - so a
// retry hours later still reports the original event.
export interface SendConversionEventJobPayload {
  platform: 'meta' | 'tiktok' | 'snap';
  shopId: number;
  orderId: number;
  eventId: string;
  // Unix seconds, taken when the order was created / paid.
  eventTime: number;
  // Major units in the order's own currency, as a decimal string.
  value: string;
  currency: string;
}

// ONB-2: copy ONE remote image a product import listed into our own storage
// (see ProductImageCopyService). The URL is public merchant-supplied data, not
// a secret; the fetch itself is SSRF-guarded (common/safe-fetch.ts).
export interface ImportCopyImageJobPayload {
  shopId: number;
  productId: number;
  url: string;
}

// Removes one private proof-of-delivery file from storage (retry/backoff/dead
// letter for free). The key is not a capability: reads are authenticated.
export interface DeleteProofPhotoJobPayload {
  shopId: number;
  key: string;
}

// CUS-5: award loyalty points for one delivered order. Carries ids only; the
// handler re-reads the order, customer and program under locks, so a stale
// payload can neither mint points nor move another tenant's.
export interface LoyaltyEarnJobPayload {
  shopId: number;
  orderId: number;
}

// MKT-1: one throttled batch of a campaign's fan-out. Carries ids only (no address,
// no body): the handler re-reads everything, and re-checks consent per recipient.
// `batch` makes each chained job's idempotency key distinct.
export interface SendCampaignBatchJobPayload {
  campaignId: number;
  batch: number;
}

// The customer's WhatsApp order confirmation (template). Only ids: the handler
// re-reads the order, shop-scoped by the job's own shopId.
export interface SendWhatsAppOrderConfirmationJobPayload {
  orderId: number;
}

// A paper for a supplier (an order or a price request) as a PDF by email. Ids only: the
// handler reads it again and makes the file.
export interface SendBuyingPaperJobPayload {
  paper: 'order' | 'request';
  id: number;
  supplierId: number;
  email: string;
  message: string | null;
}

// A paper for a company (quote, invoice, statement) by email. Ids only: the handler reads
// everything again, and leaves a reminder out when it is not needed any more.
export interface SendCompanyPaperJobPayload {
  paper: 'quote' | 'invoice' | 'statement';
  // For a statement: the company.
  id: number;
  email: string;
  message: string | null;
  subject?: string;
  why: 'sent' | 'reminder' | 'paid' | 'answer';
  from?: string;
  to?: string;
  currency?: string;
}

export type JobPayload =
  | SendCompanyPaperJobPayload
  | SendBuyingPaperJobPayload
  | SendWhatsAppOrderConfirmationJobPayload
  | LoyaltyEarnJobPayload
  | SendCampaignBatchJobPayload
  | DeleteProofPhotoJobPayload
  | SendEmailJobPayload
  | SendMerchantWhatsAppAlertJobPayload
  | ProcessSliderWebhookJobPayload
  | ComputeDailyRollupJobPayload
  | RecomputeCustomerMetricsJobPayload
  | SendConversionEventJobPayload
  | ImportCopyImageJobPayload;
