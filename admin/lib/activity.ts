import type { AuditLogEntry } from "./types";
import { providerLabel } from "./channels";
import { formatMoney } from "./money";

// The activity log in plain words. Every action the backend records is named here; one
// that is not yet reads as its own words, so nothing is ever hidden.
export const AREAS: { label: string; kinds: string[] }[] = [
  { label: "Orders", kinds: ["order", "orderreturn", "creditnote"] },
  { label: "Point of sale", kinds: ["pos_bill"] },
  { label: "Phone orders and drafts", kinds: ["draft_order"] },
  { label: "Marketplaces", kinds: ["channelorder", "channelconnection", "channelitemmapping", "noon_connection"] },
  { label: "Shopify and Udora", kinds: ["shopifystore", "udoraconnection", "udorashoplink", "udorastore"] },
  { label: "Riders and delivery", kinds: ["driver", "delivery_run", "rider_settings", "deliveryzone"] },
  { label: "Products", kinds: ["product", "variant", "collection", "brand", "metafield_definition", "template"] },
  { label: "Stock and suppliers", kinds: ["ingredient", "ingredientcategory", "supplier", "purchaseorder", "pricerequest", "supplierbill", "supplierpayment", "buyingsetting"] },
  { label: "Customers", kinds: ["customer", "customersegment", "customertag", "surveyresponse", "loyaltyprogram"] },
  { label: "Marketing", kinds: ["campaign", "discount", "biolink", "sending_domain"] },
  { label: "Team", kinds: ["user"] },
  { label: "Log ins and security", kinds: ["auth"] },
  { label: "Shop settings", kinds: ["shop", "outlet", "taxclass", "url_redirect", "menuitem", "maps_health"] },
];

const LABELS: Record<string, string> = {
  CUSTOMER_DATA_DELETION: "Deleted a customer's data",
  CUSTOMER_DATA_EXPORT: "Exported a customer's data",
  "analytics_settings.updated": "Changed tracking pixels",
  "auth.2fa_disabled": "Turned off two-step log in",
  "auth.2fa_enabled": "Turned on two-step log in",
  "auth.2fa_recovery_codes_regenerated": "Made new recovery codes",
  "auth.2fa_reset_by_admin": "Reset someone's two-step log in",
  "auth.login": "Logged in",
  "auth.session_revoked": "Logged out a device",
  "auth.sessions_revoked_others": "Logged out all other devices",
  "biolink.deleted": "Deleted bio link",
  "brand.created": "Added brand",
  "brand.deleted": "Deleted brand",
  "brand.updated": "Changed brand",
  "buying.item_changed": "Changed how an item is bought",
  "buying.note_added": "Added a buying note",
  "buying.note_removed": "Removed a buying note",
  "buying.settings_changed": "Changed buying settings",
  "buying.suppliers_ordered": "Changed the order of an item's suppliers",
  "buying.unit_added": "Added a buying unit",
  "buying.unit_removed": "Removed a buying unit",
  "campaign.cancelled": "Cancelled campaign",
  "campaign.created": "Created campaign",
  "campaign.sent": "Sent campaign",
  "campaign.test_sent": "Sent a test of a campaign",
  "campaign.updated": "Changed campaign",
  "channel.availability_set": "Changed what is on sale in a marketplace",
  "channel.connection_created": "Connected a marketplace",
  "channel.connection_deleted": "Removed a marketplace",
  "channel.connection_disabled": "Turned off a marketplace",
  "channel.connection_enabled": "Turned on a marketplace",
  "channel.connection_updated": "Changed a marketplace connection",
  "channel.deliveroo_cover_changed": "Changed the Deliveroo cover photo",
  "channel.deliveroo_sync": "Sent products to Deliveroo",
  "channel.mapping_deleted": "Unlinked a marketplace product",
  "channel.mapping_saved": "Linked a marketplace product",
  "channel.prep_time_set": "Changed marketplace preparation time",
  "channel.verification_requested": "Asked for a marketplace check",
  "channel_order.accepted": "Accepted marketplace order",
  "channel_order.cleared_late": "Cleared a late marketplace order",
  "channel_order.marked_ready": "Marked marketplace order ready",
  "channel_order.received": "Marketplace order came in",
  "channel_order.rejected": "Rejected marketplace order",
  "channel_order.scheduled_confirmed": "Confirmed a scheduled marketplace order",
  "collection.deleted": "Deleted collection",
  "collection.imported": "Imported collection",
  "customer.consent.recorded": "Recorded marketing permission",
  "customer.imported": "Imported customers",
  "customer.loyalty.adjusted": "Changed loyalty points",
  "customer.merged": "Merged customers",
  "customer.note.created": "Added customer note",
  "customer.note.deleted": "Deleted customer note",
  "customer.segment.created": "Created segment",
  "customer.segment.deleted": "Deleted segment",
  "customer.segment.updated": "Changed segment",
  "customer.store_credit.deducted": "Took away store credit",
  "customer.store_credit.granted": "Gave store credit",
  "customer.tag.assigned": "Tagged customers",
  "customer.tag.created": "Created tag",
  "customer.tag.deleted": "Deleted tag",
  "customer.tag.unassigned": "Removed a tag from customers",
  "delivery.cash_discrepancy": "Cash did not match the order",
  "delivery_run.cancelled": "Cancelled delivery run",
  "delivery_run.created": "Created delivery run",
  "delivery_run.dispatched": "Sent out delivery run",
  "delivery_run.link_issued": "Made a driver link",
  "delivery_run.link_revoked": "Cancelled a driver link",
  "delivery_run.stop_removed": "Removed a stop from a run",
  "delivery_run.stops_added": "Added stops to a run",
  "delivery_run.updated": "Changed delivery run",
  "delivery_zone.mapping_confirmed": "Confirmed a delivery zone's areas",
  "discount.deleted": "Deleted discount",
  "draft_order.cancelled": "Cancelled draft order",
  "draft_order.converted": "Turned draft into an order",
  "draft_order.created": "Created draft order",
  "draft_order.edited": "Changed draft order",
  "draft_order.invoice_emailed": "Emailed a payment link",
  "draft_order.link_cancelled": "Cancelled a payment link",
  "draft_order.link_sent": "Made a payment link",
  "driver.activated": "Turned on rider",
  "driver.cash_received": "Received cash from rider",
  "driver.created": "Added rider",
  "driver.deactivated": "Turned off rider",
  "driver.deleted": "Deleted rider",
  "driver.updated": "Changed rider",
  "fulfilment_limits.updated": "Changed order limits",
  "ingredient.deleted": "Deleted stock item",
  "ingredient_category.deleted": "Deleted stock category",
  "loyalty.program_saved": "Changed loyalty program",
  "maps_health.resolved": "Cleared a map problem",
  "menuitem.deleted": "Deleted menu link",
  "menuitem.hide_empty_changed": "Changed links to empty collections",
  "merchant_feed.token_changed": "Changed the Google product feed link",
  "metafield_definition.created": "Added custom field",
  "metafield_definition.deleted": "Deleted custom field",
  "metafield_definition.updated": "Changed custom field",
  "metafield_values.set": "Filled in custom fields",
  "noon.disconnected": "Disconnected noon",
  "noon.invoice_uploaded": "Sent invoice to noon",
  "noon.key_saved": "Saved the noon key",
  "noon.listing_saved": "Changed a noon listing",
  "noon.settings_changed": "Changed noon settings",
  "noon.shipment_cancelled": "Cancelled noon shipment",
  "noon.shipment_created": "Created noon shipment",
  "noon.warehouse_mapped": "Linked a noon warehouse",
  "noon.webhook_regenerated": "Made a new noon web address",
  "order.credit_note.issued": "Issued credit note",
  "order.deliveroo_item_substituted": "Replaced an item (Deliveroo)",
  "order.deliveroo_items_changed": "Changed items (Deliveroo)",
  "order.deliveroo_more_time": "Asked Deliveroo for more time",
  "order.deliveroo_rider_status": "Deliveroo rider moved",
  "order.delivery_failed": "Delivery failed",
  "order.delivery_photo_hidden": "Hid a delivery photo",
  "order.delivery_photo_shown": "Showed a delivery photo",
  "order.dropoff_pin_set": "Moved the map pin",
  "order.items_edited": "Changed order items",
  "order.marketplace_items_changed": "Items changed by the marketplace",
  "order.money_back.recorded": "Recorded money given back",
  "order.money_back.sent": "Refunded money owed back",
  "order.ready": "Marked order ready",
  "order.rescheduled": "Changed date or time",
  "order.return.created": "Recorded a return",
  "order.return.marked_refunded": "Marked a return as refunded",
  "order.rider_accepted": "Rider accepted order",
  "order.rider_assigned": "Gave order to a rider",
  "order.rider_handed_back": "Rider gave order back",
  "order.rider_offer_cancelled": "Stopped asking riders",
  "order.rider_offered": "Offered order to riders",
  "order.rider_removed": "Took order from rider",
  "order.status_changed": "Changed order status",
  "order.unpaid_allowed": "Went on with an unpaid order",
  "order_template.deleted": "Deleted an order template",
  "order_template.saved": "Saved an order template",
  "pos.bill_cancelled": "Cleared a bill on the till",
  "pos.bill_split": "Split a bill on the till",
  "pos.bills_joined": "Joined two bills on the till",
  "pos.booking_changed": "Changed a table booking",
  "pos.booking_day": "Opened or closed a day for table bookings",
  "pos.cash_in": "Put cash in the till",
  "pos.cash_out": "Took cash out of the till",
  "pos.choices_changed": "Changed what the till asks for an item",
  "pos.discount_given": "Gave a discount on the till",
  "pos.discount_removed": "Took a discount off on the till",
  "pos.guest_code_replaced": "Made a new QR code for guests",
  "pos.guest_order_accepted": "Put an order from a guest on the bill",
  "pos.guest_order_refused": "Refused an order from a guest",
  "pos.item_removed": "Took an item off a bill on the till",
  "pos.payment_removed": "Took a payment off on the till",
  "pos.payment_taken": "Took a payment on the till",
  "pos.plan_changed": "Changed the tables of a branch",
  "pos.practice_cleared": "Cleared practice mode on the till",
  "pos.practice_started": "Set up practice mode on the till",
  "pos.price_lists_changed": "Changed the special price lists",
  "pos.prices_chosen": "Chose special prices on the till",
  "pos.refund_given": "Gave money back on the till",
  "pos.sent_item_removed": "Took off an item the kitchen already had",
  "pos.service_changed": "Changed the service charge on a bill",
  "pos.settings_changed": "Changed the point of sale settings",
  "pos.stations_changed": "Changed the kitchen screens",
  "pos.till_changed": "Changed the list of tills",
  "pos.till_closed": "Closed a till",
  "pos.till_opened": "Opened a till",
  "price_request.answered": "Saved a supplier's answer",
  "price_request.cancelled": "Cancelled a price request",
  "price_request.changed": "Changed a price request",
  "price_request.created": "Created a price request",
  "price_request.ordered": "Made orders from a price request",
  "price_request.sent": "Sent a price request",
  "product.bulk_imported": "Imported products",
  "product.bulk_price_changed": "Changed many prices",
  "product.bulk_status_changed": "Changed many products' status",
  "product.deleted": "Deleted product",
  "product.images_renamed": "Renamed product photos",
  "product.price_changed": "Changed price",
  "product.salla_imported": "Imported products from Salla",
  "product.shopify_imported": "Imported products from Shopify",
  "product.status_changed": "Changed product status",
  "product.zid_imported": "Imported products from Zid",
  "purchase_order.approval_asked": "Asked for approval of a purchase order",
  "purchase_order.approved": "Approved purchase order",
  "purchase_order.cancelled": "Cancelled purchase order",
  "purchase_order.closed_short": "Closed a purchase order that came short",
  "purchase_order.cost_added": "Added a cost to a purchase order",
  "purchase_order.cost_removed": "Removed a cost from a purchase order",
  "purchase_order.created": "Created purchase order",
  "purchase_order.emailed": "Emailed purchase order",
  "purchase_order.lines_replaced": "Changed purchase order items",
  "purchase_order.receipt_reversed": "Took back a receipt",
  "purchase_order.received": "Received purchase order",
  "purchase_order.refused": "Refused purchase order",
  "purchase_order.sent": "Sent purchase order",
  "purchase_order.updated": "Changed purchase order",
  "reorder_point.set": "Changed when to reorder",
  "review.featured": "Showed a review on the store",
  "review.unfeatured": "Removed a review from the store",
  "rider_settings.updated": "Changed rider settings",
  "sending_domain.removed": "Removed email domain",
  "sending_domain.set": "Added email domain",
  "sending_domain.verified": "Verified email domain",
  "shop.require_2fa_changed": "Changed the two-step log in rule",
  "shopify.app_uninstalled": "Shopify app was removed",
  "shopify.connected": "Connected Shopify",
  "shopify.customer_data_request": "Shopify asked for a customer's data",
  "shopify.customer_redacted": "Shopify asked to delete a customer's data",
  "shopify.disconnected": "Disconnected Shopify",
  "shopify.link_code_created": "Made a Shopify link code",
  "shopify.linked": "Linked Shopify store",
  "shopify.order_imported": "Shopify order came in",
  "shopify.settings_changed": "Changed Shopify settings",
  "shopify.shop_redacted": "Shopify asked to delete the shop's data",
  "shopify.sync_started": "Started a Shopify sync",
  "special_day.removed": "Removed special date",
  "special_day.saved": "Saved special date",
  "staff.created": "Added team member",
  "staff.deleted": "Deleted team member",
  "staff.invited": "Invited team member",
  "staff.ownership_transferred": "Made someone else the owner",
  "staff.password_reset_sent": "Sent a password reset",
  "staff.signed_out": "Logged out a team member",
  "staff.switched_off": "Turned off team member",
  "staff.switched_on": "Turned on team member",
  "staff.updated": "Changed team member",
  "supplier.archived": "Archived supplier",
  "supplier.bank_changed": "Changed a supplier's bank account",
  "supplier.created": "Added supplier",
  "supplier.deleted": "Deleted supplier",
  "supplier.details_changed": "Changed a supplier's buying details",
  "supplier.updated": "Changed supplier",
  "supplier_agreement.created": "Created agreed prices",
  "supplier_agreement.ended": "Ended agreed prices",
  "supplier_bill.changed": "Changed supplier bill",
  "supplier_bill.confirmed": "Confirmed supplier bill",
  "supplier_bill.created": "Added supplier bill",
  "supplier_bill.difference_accepted": "Accepted a difference on a supplier bill",
  "supplier_bill.voided": "Voided supplier bill",
  "supplier_complaint.created": "Reported a problem with a supplier",
  "supplier_complaint.solved": "Solved a problem with a supplier",
  "supplier_contact.created": "Added supplier contact",
  "supplier_contact.deleted": "Deleted supplier contact",
  "supplier_contact.updated": "Changed supplier contact",
  "supplier_item.deleted": "Removed a supplier's item",
  "supplier_item.saved": "Saved a supplier's item",
  "supplier_payment.bank_list": "Exported payments for the bank",
  "supplier_payment.recorded": "Recorded a payment to a supplier",
  "supplier_payment.voided": "Voided a payment to a supplier",
  "supplier_price.deleted": "Removed a supplier price",
  "supplier_price.imported": "Imported supplier prices",
  "supplier_price.saved": "Saved a supplier price",
  "tax_class.created": "Added tax rate",
  "tax_class.deleted": "Deleted tax rate",
  "tax_class.updated": "Changed tax rate",
  "template.deleted": "Deleted template",
  "udora.connected": "Connected Udora",
  "udora.credentials_replaced": "Changed Udora details",
  "udora.disconnected": "Disconnected Udora",
  "udora.order_imported": "Udora order came in",
  "udora.shop_linked": "Linked Udora shop",
  "udora.shop_selected": "Chose the Udora shop",
  "udora.shop_unlinked": "Unlinked Udora shop",
  "udora.shop_updated": "Changed Udora shop",
  "udora.writeback_changed": "Changed sending status back to Udora",
  "url_redirect.created": "Added redirect",
  "url_redirect.deleted": "Deleted redirect",
  "url_redirect.imported": "Imported redirects",
  "url_redirect.not_found_log_cleared": "Cleared the missing pages list",
  "url_redirect.settings_updated": "Changed redirect settings",
  "url_redirect.updated": "Changed redirect",
  "whatsapp.order_confirmation_updated": "Changed WhatsApp order messages",
};

const words = (text: string) => {
  const t = text.replace(/[._]+/g, " ").toLowerCase().trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export const actionLabel = (action: string) => (Object.hasOwn(LABELS, action) ? LABELS[action] : words(action));

const KIND_NAMES: Record<string, string> = {
  order: "Order",
  orderreturn: "Return",
  creditnote: "Credit note",
  draft_order: "Draft order",
  channelorder: "Marketplace order",
  channelconnection: "Marketplace",
  channelitemmapping: "Marketplace product",
  noon_connection: "noon",
  shopifystore: "Shopify",
  udoraconnection: "Udora",
  udorashoplink: "Udora shop",
  udorastore: "Udora",
  driver: "Rider",
  delivery_run: "Delivery run",
  rider_settings: "Rider settings",
  deliveryzone: "Delivery zone",
  metafield_definition: "Custom field",
  ingredient: "Stock item",
  ingredientcategory: "Stock category",
  purchaseorder: "Purchase order",
  customersegment: "Segment",
  customertag: "Tag",
  surveyresponse: "Review",
  loyaltyprogram: "Loyalty program",
  biolink: "Bio link",
  sending_domain: "Email domain",
  user: "Team member",
  auth: "Log in",
  outlet: "Branch",
  taxclass: "Tax rate",
  url_redirect: "Redirect",
  menuitem: "Menu link",
  maps_health: "Map",
};

// "Deliveroo order 5521": the number the marketplace itself shows for it.
function marketplaceOrder(e: AuditLogEntry): string {
  const { provider, externalOrderId } = obj(e.after);
  const name = typeof provider === "string" ? `${providerLabel(provider)} order` : "Marketplace order";
  const number = e.entityName || (typeof externalOrderId === "string" ? externalOrderId : "");
  return number ? `${name} ${number}` : name;
}

// "Order #1024", "Red roses", "Whole shop". An id is only our own number, so it is never
// passed off as an order number.
export function subjectOf(e: AuditLogEntry): string {
  if (e.entityType === "order" && e.entityName) return `Order #${e.entityName}`;
  if (e.entityType === "channelorder") return marketplaceOrder(e);
  if (e.entityName) return e.entityName;
  if (e.entityType === "shop") return "Whole shop";
  if (e.entityType === "auth") return "";
  return KIND_NAMES[e.entityType] ?? words(e.entityType);
}

type Values = Record<string, unknown>;
const FIELDS: Record<string, string> = {
  customerTold: "Customer emailed",
  name: "Name",
  label: "Name",
  code: "Code",
  sku: "SKU",
  status: "Status",
  active: "On",
  enabled: "On",
  role: "Role",
  canDeliver: "Can deliver",
  require2fa: "Required",
  price: "Price",
  compareAtPrice: "Old price",
  rate: "Rate",
  total: "Total",
  subtotal: "Total",
  refundAmount: "Refund",
  amount: "Amount",
  expected: "Expected",
  received: "Received",
  collected: "Collected",
  itemCount: "Items",
  lineCount: "Items",
  lines: "Items",
  stops: "Stops",
  riders: "Riders",
  minutes: "Minutes",
  quantity: "Quantity",
  points: "Points",
  riderStatus: "Rider",
  day: "Date",
  slot: "Time",
  reason: "Reason",
  note: "Note",
  text: "Change",
  number: "Number",
  invoiceNr: "Invoice",
  awbNr: "Tracking number",
  provider: "Marketplace",
  acceptSeconds: "Seconds to accept",
  stockBuffer: "Stock kept back",
  reorderPoint: "Reorder at",
  reorderQuantity: "Reorder amount",
  created: "Added",
  updated: "Changed",
  skipped: "Skipped",
  errors: "Problems",
  customerCount: "Customers",
};
const MONEY = new Set(["price", "compareAtPrice", "total", "subtotal", "refundAmount", "amount", "expected", "received", "collected"]);

const obj = (v: unknown): Values => (v && typeof v === "object" && !Array.isArray(v) ? (v as Values) : {});

function show(key: string, value: unknown, currency: string | null): string {
  if (value === null || value === undefined || value === "") return "nothing";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (Array.isArray(value)) return String(value.length);
  if (MONEY.has(key)) return formatMoney(value as string, currency) || String(value);
  return key === "status" || key === "riderStatus" || key === "role" || key === "reason" || key === "provider" ? words(String(value)) : String(value);
}

// What changed, from the fields a person can read. Ids, keys and internal fields are left
// out; the action's own words already say the rest.
export function describeChange(e: AuditLogEntry, shopCurrency: string | null): string {
  const before = obj(e.before);
  const after = obj(e.after);
  const meta = obj(e.metadata);
  if (e.action === "product.bulk_price_changed") {
    const by = meta.mode === "percentage" ? `${meta.value}%` : formatMoney(meta.value as string, shopCurrency);
    return `${(meta.updated as unknown[] | undefined)?.length ?? "?"} products by ${by}`;
  }
  if (e.action === "special_day.saved") {
    const days = (after.days as string[] | undefined) ?? [];
    const when = days.length > 1 ? `${days[0]} to ${days[days.length - 1]}` : (days[0] ?? "");
    return [after.name, when].filter(Boolean).join(", ");
  }
  if (e.action === "order.deliveroo_items_changed") {
    const items = (meta.items as { name: string; from: number; to: number }[] | undefined) ?? [];
    return items.map((i) => `${i.name}: ${i.from} to ${i.to}`).join(", ");
  }
  // An entry that says its own currency is shown in it, never in today's.
  const currency = (after.currency ?? before.currency ?? shopCurrency) as string | null;
  const all = { ...before, ...meta, ...after };
  return Object.keys(all)
    .filter((k) => Object.hasOwn(FIELDS, k) && (typeof all[k] !== "object" || all[k] === null || Array.isArray(all[k])))
    .flatMap((k) => {
      const now = k in after ? after[k] : k in meta ? meta[k] : undefined;
      if (k in before && now !== undefined) {
        const [a, b] = [show(k, before[k], currency), show(k, now, currency)];
        return a === b ? [] : [`${FIELDS[k]}: ${a} to ${b}`];
      }
      // On a change, a field that was not touched is noise; on a removal it says what went.
      if (now === undefined) return Object.keys(after).length ? [] : [`${FIELDS[k]}: ${show(k, before[k], currency)}`];
      return now === null || now === "" ? [] : [`${FIELDS[k]}: ${show(k, now, currency)}`];
    })
    .join(", ");
}
