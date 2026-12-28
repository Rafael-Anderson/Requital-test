"use client";

import { rememberRecentOrder } from "./recent-order";
import { useT } from "@/lib/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useShop } from "@/lib/shop-context";
import { quoteCartTax } from "@/lib/order-tax";
import { useMapsFailure } from "@/lib/maps-status";
import { buildQuoteRequest, quoteBlocksSubmit, useDeliveryQuote } from "@/lib/useDeliveryQuote";
import { useAvailability } from "@/lib/useAvailability";
import { useCart } from "@/lib/cart";
import { useAuth } from "@/lib/auth";
import { captureAbandonedCart, createOrder, HttpError, listMyAddresses } from "@/lib/api";
import {
  attemptEnded,
  checkoutAttemptKey,
  discardCheckoutAttempt,
  forgetUnpaidCheckout,
  payloadSignature,
  rememberUnpaidCheckout,
  unpaidCheckout,
} from "@/lib/checkout-attempt";
import { holdRecoveredDetails, recoveredDetails } from "@/lib/recovered-details";
import {
  dateKeyInTimezone,
  generateTimeSlots,
  isDateBlocked,
  localDateKey,
  minutesSinceMidnightInTimezone,
} from "@/lib/slots";
import { resolvePaymentMethods } from "@/lib/payment-methods";
import { effectiveOrderType, resolveFulfilmentOptions } from "@/lib/fulfilment";
import { forgetGiftFor } from "@/lib/gift";
import { useGift } from "@/lib/useGift";
import { getStoredReferralCode } from "@/lib/referral";
import { sanitizePhoneInput } from "@/lib/phone";
import { RECEIVER_PHONE_PATTERN } from "@/lib/checkout-validation";
import { track, type AnalyticsItem } from "@/lib/analytics";
import { buildOrderAttribution } from "@/lib/attribution";
import { buildPurchasePayload, stashPurchase } from "@/lib/purchase-tracking";
import type { CustomerAddress, OrderType, PaymentMethod } from "@/lib/types";

function cartAnalyticsItems(items: { productId: number; name: string; price: number; quantity: number; variantLabel?: string }[]): AnalyticsItem[] {
  return items.map((i) => ({ id: i.productId, name: i.name, price: i.price, quantity: i.quantity, variant: i.variantLabel }));
}

// All checkout state, derived values, and submit handling — pulled out of
// the page component so the presentation (components/checkout/CheckoutLayout.tsx,
// the one-page two-column checkout) is separate from how an order actually gets
// placed.
export function useCheckoutForm() {
  const router = useRouter();
  const { shopSlug, shopBasePath, shop, outlets, themeConfig } = useShop();
  const { items, subtotal, discountCode, giftCardCode, note, clear } = useCart();
  // Written in the cart. A note left over from before the shop turned notes off is not sent.
  const cartNote = themeConfig?.globalSettings.cart?.orderNote === true ? note.trim() : "";
  const { customer } = useAuth();
  const [discountAmount, setDiscountAmount] = useState<number | null>(null);
  // The amount actually applied is capped server-side at min(remaining
  // balance, order total) — this local value is just the card's remaining
  // balance (from the live validate call), so it can over-apply relative to
  // the true total here; the display below already clamps with Math.max(0, ...),
  // and the server is the only one that ever actually draws down the balance.
  const [giftCardAmount, setGiftCardAmount] = useState<number | null>(null);
  // CUS-6: only a yes/no. How much is applied is the server's call.
  const [useStoreCredit, setUseStoreCredit] = useState(false);
  const total = Math.max(0, subtotal - (discountAmount ?? 0) - (giftCardAmount ?? 0));
  // The tax quote shown at checkout. A display mirror of the server's per-line
  // computation (see lib/order-tax.ts) - the server recomputes and charges its
  // own number at order creation. Computed once here for the summary.
  const taxQuote = quoteCartTax({
    lines: items.map((i) => ({
      amount: i.price * i.quantity,
      taxRate: i.taxRate,
    })),
    discountAmount: discountAmount ?? 0,
    taxInclusive: Boolean(shop?.taxInclusive),
    fallbackRate: Number(shop?.taxRate ?? 0),
  });

  const deliveryPaymentMethods = resolvePaymentMethods(shop, "delivery");
  const pickupPaymentMethods = resolvePaymentMethods(shop, "pickup");

  // Outlet first: what can be chosen (delivery, pickup or both) is decided per
  // outlet by resolveFulfilmentOptions, so an outlet that offers nothing is never
  // listed and the order type is derived from the selected outlet, never stored
  // next to it (see lib/fulfilment.ts).
  const outletOptions = outlets.filter((o) => resolveFulfilmentOptions(shop, o).mode !== "none");
  const [outletId, setOutletId] = useState<number | null>(null);
  useEffect(() => {
    if (outletOptions.length > 0 && (outletId === null || !outletOptions.some((o) => o.id === outletId))) {
      setOutletId(outletOptions[0].id);
    }
  }, [outletOptions, outletId]);
  const selectedOutlet = outletOptions.find((o) => o.id === outletId) ?? null;
  // With no usable outlet, resolve against the first one so the reason is
  // specific ("outlet offers neither" vs "no payment method").
  const fulfilment = resolveFulfilmentOptions(shop, selectedOutlet ?? outlets[0] ?? null);
  // The shopper's preference survives an outlet switch: A (both) -> B (delivery
  // only) -> A shows their pickup choice again.
  const t = useT();
  const [preferredOrderType, setOrderType] = useState<OrderType>(() => (recoveredDetails(shopSlug)?.orderType === "pickup" ? "pickup" : "delivery"));
  const orderType = effectiveOrderType(fulfilment, preferredOrderType);

  // From a reminder's link: what they had typed when they went to pay.
  const [back] = useState(() => recoveredDetails(shopSlug));
  const [customerName, setCustomerName] = useState(back?.customerName ?? "");
  const [customerPhone, setCustomerPhoneRaw] = useState(sanitizePhoneInput(back?.customerPhone ?? ""));
  // Sanitized once here rather than at each presentational component's
  // input onChange — both the single-page and step-by-step layouts get the
  // same phone-input filtering for free, with no risk of one preset
  // forgetting to apply it.
  const setCustomerPhone = (value: string) => setCustomerPhoneRaw(sanitizePhoneInput(value));
  const [customerEmail, setCustomerEmail] = useState(back?.customerEmail ?? "");
  const [customerAddress, setCustomerAddress] = useState(back?.address?.address ?? "");
  // No default: a silent "Dubai" picked a zone fee the customer never chose. The
  // region field is required for delivery (the browser enforces it), and there is
  // none for pickup, where the customer gives no address.
  const [regionId, setRegionId] = useState<number | null>(back?.address?.regionId ?? null);
  const [area, setArea] = useState(back?.address?.area ?? "");
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(() => {
    const { latitude = null, longitude = null } = back?.address ?? {};
    return latitude !== null && longitude !== null ? { latitude, longitude } : null;
  });
  const [locating, setLocating] = useState(false);
  const [deliveryNotes, setDeliveryNotes] = useState(back?.address?.notes ?? "");
  // The gift message printed for the recipient (order.receiverMessage).
  const [receiverMessage, setReceiverMessage] = useState("");
  // A separate RECEIVER. Off = the customer is the receiver and nothing extra is
  // stored or sent; on = a receiver name and phone are required and sent together.
  const [receiverTicked, setReceiverIsOther] = useState(false);
  const [receiverName, setReceiverName] = useState("");
  const [receiverPhone, setReceiverPhoneRaw] = useState("");
  const setReceiverPhone = (value: string) => setReceiverPhoneRaw(sanitizePhoneInput(value));
  const gift = useGift({
    shopSlug,
    offered: shop?.giftOptions === true,
    signedIn: !!customer,
    orderType,
    methods: orderType === "pickup" ? pickupPaymentMethods : deliveryPaymentMethods,
    receiverTyped: !!receiverName.trim() || !!receiverPhone.trim(),
    onPick: (person) => {
      setReceiverIsOther(true);
      setReceiverName(person.name);
      setReceiverPhone(person.phone);
      if (!person.address) return;
      setCustomerAddress(person.address);
      setRegionId(person.regionId);
      setArea(person.area ?? "");
      setCoords(person.latitude !== null && person.longitude !== null ? { latitude: person.latitude, longitude: person.longitude } : null);
    },
  });
  // Where gift options are on, "A gift for someone else" is the one way to say it.
  const receiverIsOther = gift.offered ? gift.forOther : receiverTicked;
  // Where a gift can be marked as one, the message belongs to the gift.
  const giftMessage = !gift.offered || gift.isGift ? receiverMessage.trim() : "";
  const [deliveryDate, setDeliveryDate] = useState("");
  const [deliveryTimeSlot, setDeliveryTimeSlot] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | "">("");
  const [submitting, setSubmitting] = useState(false);
  // A ref as well as state: two submit events in the same tick both see the old
  // state, and only the ref closes that gap.
  const submitInFlight = useRef(false);
  // The latch is held while the browser leaves for the gateway. If the shopper comes
  // back with Back, the browser may restore this page from its back/forward cache
  // with that state frozen in; `persisted` is the signal, so unlock then (and only
  // then, never during the redirect itself).
  useEffect(() => {
    function onPageShow(e: PageTransitionEvent) {
      if (!e.persisted) return;
      submitInFlight.current = false;
      setSubmitting(false);
    }
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  // The shop's own "today" (see nowTick below for why it is not the browser's).
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 60000);
    return () => clearInterval(id);
  }, []);
  const now = new Date(nowTick);
  const shopTodayKey = dateKeyInTimezone(now, shop?.timezone);
  // An unusable timezone string fails closed: the calendar still needs a lower
  // bound (the browser's own day), but no same-day slot is offered.
  const minDate = shopTodayKey ?? localDateKey(now);
  // Full and closed dates, notice, special hours: only for a shop that uses them.
  const managedDates = !!orderType && !!selectedOutlet?.managedDates?.includes(orderType);
  const availability = useAvailability(shopSlug, managedDates && items.length > 0, { outletId, orderType, from: minDate, productIds: items.map((i) => i.productId) });

  // begin_checkout, once per visit to this page, as soon as the cart (restored
  // from localStorage after mount) actually has something in it. A ref, not state:
  // nothing renders from it.
  const beganCheckout = useRef(false);
  useEffect(() => {
    if (beganCheckout.current || items.length === 0) return;
    beganCheckout.current = true;
    track("begin_checkout", { items: cartAnalyticsItems(items), value: subtotal });
  }, [items, subtotal]);

  // The server's delivery fee and totals for what is in the cart right now (same
  // pricing as order creation). Drives the summary and blocks Place order when
  // the server says this cart cannot be delivered as asked.
  // Google Maps unavailable (F9): checkout stays completable with a typed address.
  const addressManual = useMapsFailure(shopSlug) !== null;
  const { state: deliveryQuote, retry: retryDeliveryQuote } = useDeliveryQuote(
    shopSlug,
    buildQuoteRequest({ items, outletId, orderType, regionId, area, coords, discountCode, addressManual, deliveryDate: managedDates ? deliveryDate : undefined }),
  );
  const quoteBlocked = quoteBlocksSubmit(deliveryQuote);

  const [error, setError] = useState<string | null>(null);

  const [prefilled, setPrefilled] = useState(false);
  useEffect(() => {
    if (!customer || prefilled) return;
    setCustomerName((v) => v || customer.name);
    setCustomerPhoneRaw((v) => v || sanitizePhoneInput(customer.phone));
    setCustomerEmail((v) => v || customer.email || "");
    setPrefilled(true);
  }, [customer, prefilled]);

  const [savedAddresses, setSavedAddresses] = useState<CustomerAddress[]>([]);
  useEffect(() => {
    if (!customer) {
      setSavedAddresses([]);
      return;
    }
    listMyAddresses(shopSlug)
      .then(setSavedAddresses)
      .catch(() => setSavedAddresses([]));
  }, [customer, shopSlug]);

  function applySavedAddress(address: CustomerAddress) {
    setCustomerAddress(address.address);
    setRegionId(address.regionId ?? null);
    setArea(address.area ?? "");
    if (address.latitude !== undefined && address.longitude !== undefined) {
      setCoords({ latitude: address.latitude, longitude: address.longitude });
    } else {
      setCoords(null);
    }
  }

  const availablePaymentMethods = gift.methods;
  useEffect(() => {
    if (!paymentMethod || !availablePaymentMethods.includes(paymentMethod)) {
      setPaymentMethod(availablePaymentMethods[0] ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderType, JSON.stringify(availablePaymentMethods)]);

  // "Today" and "now" are the SHOP's (shop.timezone), not the browser's: the
  // server enforces the same-day cutoff and the weekday hours in that zone
  // (backend/src/public/time-slots.ts), so a browser in another zone must see
  // the same calendar. Re-ticks every 60s so a slot that expires while the
  // shopper lingers on this page disappears from the picker on its own, rather
  // than only ever being caught at submit time (the server independently
  // re-validates regardless - see backend PublicService.assertValidTimeSlot -
  // this is just so the UI doesn't keep offering something already-stale).
  const shopNowMinutes = minutesSinceMidnightInTimezone(now, shop?.timezone);
  const nowMinutes = shopNowMinutes ?? 24 * 60;
  const dateForSlots = deliveryDate || minDate;
  const relevantHours = orderType === "pickup" ? shop?.pickupHours ?? null : shop?.deliveryHours ?? null;
  const gapMinutes = orderType === "pickup" ? shop?.pickupTimeSlotGapMinutes ?? 30 : shop?.deliveryTimeSlotGapMinutes ?? 60;
  const dateIsToday = deliveryDate === minDate;

  // Only meaningful (passed through) when the target date is genuinely
  // today - a future date's slots are never cutoff-filtered.
  const usualSlots = useMemo(
    () => generateTimeSlots(dateForSlots, relevantHours, gapMinutes, dateIsToday || !deliveryDate ? nowMinutes : undefined),
    [dateForSlots, relevantHours, gapMinutes, dateIsToday, deliveryDate, nowMinutes],
  );
  // Independent of whatever date is currently selected - drives the
  // calendar's own "today" cell greying out once nothing's left, even if
  // the shopper has already moved on to picking a later date.
  const todayFullyBooked = useMemo(
    () => generateTimeSlots(minDate, relevantHours, gapMinutes, nowMinutes).length === 0,
    [minDate, relevantHours, gapMinutes, nowMinutes],
  );
  const chosenDay = availability.days?.get(deliveryDate);
  const timeSlots = chosenDay ? chosenDay.slots.map((s) => s.slot) : availability.days ? [] : usualSlots;
  const fullSlots = chosenDay ? chosenDay.slots.filter((s) => s.full).map((s) => s.slot) : [];
  // The chosen date and time can be had, as far as this page knows.
  const placeFree = !availability.days || !deliveryDate || (chosenDay?.state === "open" && timeSlots.includes(deliveryTimeSlot) && !fullSlots.includes(deliveryTimeSlot));
  const dateBlocked = !availability.days && isDateBlocked(deliveryDate, minDate, shop?.allowSameDayOrders, shop?.allowNextDayOrders);

  function useMyLocation() {
    if (!navigator.geolocation) {
      setError(t("Geolocation isn't available in this browser. Search your address instead."));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
        setLocating(false);
      },
      () => {
        setError(t("Couldn't get your location. Search your address instead, or enter it manually."));
        setLocating(false);
      },
    );
  }

  // Fired on phone-field blur (see the two checkout presentational
  // component) once name+phone are both filled in — the "customer has
  // provided enough identity to be reachable" trigger point the Abandoned
  // Cart Recovery feature is built around. Fire-and-forget: never surfaced
  // to the shopper, never blocks or delays anything else on this page.
  function notifyAbandonedCart() {
    if (!customerName.trim() || !customerPhone.trim() || items.length === 0) return;
    captureAbandonedCart(shopSlug, {
      customerName,
      customerPhone,
      customerEmail: customerEmail || undefined,
      outletId: outletId ?? undefined,
      cartItems: items.map((i) => ({
        productId: i.productId,
        variantId: i.variantId,
        name: i.name,
        variantLabel: i.variantLabel,
        price: i.price,
        quantity: i.quantity,
        thumbnail: i.thumbnail,
      })),
    }).catch(() => {
      // Never surfaced — a failed capture just means no recovery email,
      // not a checkout problem.
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!orderType || !outletId || !paymentMethod || quoteBlocked || submitInFlight.current) return;
    submitInFlight.current = true;
    setSubmitting(true);
    setError(null);
    let redirecting = false;
    try {
      track("add_payment_info", { items: cartAnalyticsItems(items), value: subtotal, paymentType: paymentMethod });
      // Everything that makes this THIS order, minus the marketing attribution (whose
      // consent state may change between two submits of one order). Its signature
      // decides whether a retry is the same attempt (same key, so the server hands
      // back the same order) or a changed one (a new key): lib/checkout-attempt.ts.
      const orderPayload = {
        outletId,
        orderType,
        paymentMethod,
        customerName,
        customerPhone,
        customerEmail: customerEmail || undefined,
        // A pickup order never carries a typed delivery address, even one entered
        // before the shopper (or an outlet switch) moved it to pickup.
        customerAddress: orderType === "pickup" ? `Pickup at ${selectedOutlet?.name}` : customerAddress,
        regionId: orderType === "delivery" ? (regionId ?? undefined) : undefined,
        area: area || undefined,
        latitude: orderType === "delivery" ? coords?.latitude : undefined,
        longitude: orderType === "delivery" ? coords?.longitude : undefined,
        addressManual: orderType === "delivery" && addressManual && !coords ? true : undefined,
        deliveryDate: deliveryDate || undefined,
        deliveryTimeSlot: deliveryTimeSlot || undefined,
        deliveryNotes: deliveryNotes || undefined,
        receiverMessage: giftMessage || undefined,
        ...(gift.isGift && {
          isGift: true,
          giftHidePrices: gift.hidePrices,
          giftHideSender: gift.hideSender,
          recipientId: gift.recipientId ?? undefined,
          saveRecipient: (gift.canSave && receiverIsOther && gift.saveRecipient) || undefined,
        }),
        cartNote: cartNote || undefined,
        // Only when "Receiver is someone else" is ticked. Unticked sends neither field,
        // even if something was typed before the box was cleared.
        receiverName: receiverIsOther ? receiverName.trim() : undefined,
        receiverPhone: receiverIsOther ? receiverPhone.trim() : undefined,
        referralCode: getStoredReferralCode(shopSlug) ?? undefined,
        discountCode: discountCode ?? undefined,
        items: items.map((i) => ({
          productId: i.productId,
          variantId: i.variantId,
          quantity: i.quantity,
          giftCardAmount: i.isGiftCard ? i.price : undefined,
          note: i.note,
        })),
        giftCardCode: giftCardCode || undefined,
        useStoreCredit: useStoreCredit || undefined,
      };
      const send = async () =>
        createOrder(shopSlug, {
          ...orderPayload,
          idempotencyKey: await checkoutAttemptKey(shopSlug, payloadSignature(orderPayload)),
          previousAttempt: unpaidCheckout(shopSlug),
          // MKT-14: where this order came from + the cookie-consent state at this
          // moment. Click ids / fbp / fbc are included only if the visitor accepted.
          attribution: buildOrderAttribution(shopSlug),
        }, Boolean(customer));
      const res = await send().catch((err: unknown) => {
        // They came back after the unpaid checkout had ended. Nothing was ordered, so the
        // same button starts a new one.
        if (!(err instanceof HttpError) || err.code !== "checkout_attempt_closed") throw err;
        discardCheckoutAttempt(shopSlug);
        return send();
      });
      if (!customer && res.order.trackingToken) rememberRecentOrder(shopSlug, res.order.trackingToken);
      const purchase = buildPurchasePayload(
        { id: res.order.id, total: res.order.total, currency: res.order.currency },
        cartAnalyticsItems(items),
      );
      if (res.checkoutUrl) {
        // Leaves for the gateway: the browser purchase event is sent when the
        // customer returns (orders/<token>, once the server says paid), see lib/purchase-tracking.ts.
        stashPurchase(res.order.id, purchase);
        if (res.order.trackingToken) rememberUnpaidCheckout(shopSlug, res.order.trackingToken);
        // Stay "submitting" while the browser leaves: re-enabling the button here
        // would let a second click place a second order.
        // The attempt key is KEPT here on purpose: if they come back (Back, or the
        // gateway's cancel link) and submit the same cart again, the server returns
        // this same order with a fresh payment session instead of a second order.
        redirecting = true;
        window.location.href = res.checkoutUrl;
        return;
      }
      // Paid already, in another tab or a moment ago: its own page sends the event, from
      // what was parked when they left to pay.
      if (res.order.trackingToken === null || res.order.trackingToken !== unpaidCheckout(shopSlug)) track("purchase", purchase);
      forgetUnpaidCheckout(shopSlug);
      discardCheckoutAttempt(shopSlug);
      holdRecoveredDetails(shopSlug, null);
      forgetGiftFor(shopSlug);
      clear();
      // The confirmation page reads the order with its tracking token, never its
      // sequential id (an id in a URL must not open an order).
      router.push(
        res.order.trackingToken
          ? `${shopBasePath}/orders/${res.order.trackingToken}`
          : `${shopBasePath}/orders/track`,
      );
    } catch (err) {
      // The server says this attempt is over (the payment gateway failed and the
      // order was cancelled, or the key was closed or reused): the next submit is a
      // new attempt with a new key. Any other failure, a dropped connection included,
      // keeps the key, so retrying cannot create a second order if the first did land.
      if (err instanceof HttpError && attemptEnded(err.code)) discardCheckoutAttempt(shopSlug);
      // Somebody else took the last place: show what is left, with the next free time.
      if (err instanceof HttpError && (err.code === "slot_full" || err.code === "day_full")) availability.reload();
      setError(err instanceof Error ? err.message : t("Could not place order"));
    } finally {
      if (!redirecting) {
        submitInFlight.current = false;
        setSubmitting(false);
      }
    }
  }

  // A time slot is required once (and only once) a delivery/pickup date has
  // been picked — the date itself stays optional. See backend
  // PublicService.assertValidTimeSlot for the authoritative, server-side
  // version of this same requirement.
  const canSubmit =
    !submitting &&
    !quoteBlocked &&
    !!orderType &&
    !!paymentMethod &&
    availablePaymentMethods.includes(paymentMethod) &&
    !dateBlocked &&
    (deliveryDate ? !!deliveryTimeSlot : !availability.required) &&
    placeFree &&
    // A ticked "Receiver is someone else" needs both a name and a valid phone.
    (!receiverIsOther || (!!receiverName.trim() && RECEIVER_PHONE_PATTERN.test(receiverPhone.trim()))) &&
    (selectedOutlet ? selectedOutlet.isOpen : false);

  // Why Place order is off, in words, for the cases the page does not already
  // explain next to the field (a closed outlet and an unavailable delivery have
  // their own messages). null while the button is enabled or the reason is shown
  // elsewhere.
  const blockedReason =
    canSubmit || submitting
      ? null
      : availablePaymentMethods.length === 0
        ? t("No payment method is available for this order.")
        : !deliveryDate && availability.required
          ? orderType === "pickup" ? t("Choose a pickup date to place your order.") : t("Choose a delivery date to place your order.")
          : deliveryDate && (!deliveryTimeSlot || !placeFree)
            ? availability.days ? t("Choose a free time slot to place your order.") : t("Choose a time slot to place your order.")
            : null;

  return {
    shopSlug,
    shop,
    items,
    subtotal,
    taxQuote,
    total,
    deliveryQuote,
    retryDeliveryQuote,
    quoteBlocked,
    discountAmount,
    setDiscountAmount,
    giftCardAmount,
    setGiftCardAmount,
    useStoreCredit,
    setUseStoreCredit,
    fulfilment,
    orderType,
    setOrderType,
    outletOptions,
    outletId,
    setOutletId,
    selectedOutlet,
    customerName,
    setCustomerName,
    customerPhone,
    setCustomerPhone,
    customerEmail,
    setCustomerEmail,
    customerAddress,
    setCustomerAddress,
    regionId,
    setRegionId,
    area,
    setArea,
    coords,
    setCoords,
    locating,
    useMyLocation,
    deliveryNotes,
    setDeliveryNotes,
    cartNote,
    gift,
    receiverMessage,
    setReceiverMessage,
    receiverIsOther,
    setReceiverIsOther,
    receiverName,
    setReceiverName,
    receiverPhone,
    setReceiverPhone,
    deliveryDate,
    setDeliveryDate,
    deliveryTimeSlot,
    setDeliveryTimeSlot,
    paymentMethod,
    setPaymentMethod,
    availablePaymentMethods,
    submitting,
    error,
    savedAddresses,
    applySavedAddress,
    handleSubmit,
    notifyAbandonedCart,
    minDate,
    timeSlots,
    dateIsToday,
    dateBlocked,
    todayFullyBooked,
    availability,
    fullSlots,
    placeFree,
    canSubmit,
    blockedReason,
  };
}

export type CheckoutFormState = ReturnType<typeof useCheckoutForm>;
