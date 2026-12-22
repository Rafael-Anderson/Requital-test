import { HttpException, Injectable } from '@nestjs/common';
import type {
  CreateDeliveryParams,
  CreatedDelivery,
  DeliveryProvider,
  DeliveryProviderCredentials,
  DeliveryQuote,
  DeliveryQuoteParams,
  DeliveryStatus,
} from './slider-delivery.interface';
import { createLogger } from '../../common/logging/logger';
import { outboundFetch } from '../../common/outbound-guard';

const logger = createLogger('SliderDeliveryProvider');

interface SliderFareVehicle {
  vehicle_type: string;
  delivery_fee: number;
  is_available: boolean;
  unavailable_reason: string | null;
}

interface SliderFareResponse {
  distance_km: number;
  duration_minutes: number;
  vehicles: SliderFareVehicle[];
}

interface SliderCreateResponse {
  order_number: number;
  status: string;
  fare: number;
  currency: string;
  distance_km: number;
  tracking_url: string;
  created_at: string;
}

// Documented response of GET /deliveries/{order_number} (partner API v1).
interface SliderStatusResponse {
  order_number: number;
  order_id?: string;
  status: string;
  order_time?: string;
  tracking_url: string;
  driver?: {
    name: string;
    phone_number: string;
    latitude: number;
    longitude: number;
    vehicle: string;
  } | null;
}

const STATUS_MESSAGES: Record<number, string> = {
  400: 'Slider rejected the request as malformed',
  401: 'Slider rejected the API key configured for this shop',
  402: 'This shop’s Slider wallet has insufficient balance',
  403: 'This delivery does not belong to this shop’s Slider account',
  404: 'Slider delivery not found',
  422: 'Slider rejected this delivery (validation failed: check COD/schedule/area)',
  500: 'Slider had a server error: try again shortly',
};

// One retry, only on a genuinely-received 5xx response — never on a
// thrown/network error (timeout, DNS, abort). This is what makes "never
// retry POST /deliveries on timeout without first checking status by
// order_id" hold for free: a timeout throws before a response exists, so it
// always falls through to the caller unretried, for every method here —
// there is no per-endpoint special case to keep in sync.
async function sliderFetch<T>(
  url: string,
  init: RequestInit,
  apiKey: string,
  timeoutMs?: number,
): Promise<T> {
  const headers = {
    'X-Slider-Key': apiKey,
    'Content-Type': 'application/json',
    ...init.headers,
  };
  let res: Response;
  let attempt = 0;
  for (;;) {
    attempt += 1;
    res = await outboundFetch('slider')(url, {
      ...init,
      headers,
      ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    });
    if (res.ok || res.status < 500 || attempt >= 2) break;
    logger.warn(`Slider ${res.status} on attempt ${attempt}, retrying once`, {
      url,
    });
  }
  if (!res.ok) {
    const message =
      STATUS_MESSAGES[res.status] ?? `Slider API error (${res.status})`;
    let detail = '';
    try {
      const body = (await res.json()) as { message?: string };
      if (body.message) detail = `: ${body.message}`;
    } catch {
      // Non-JSON error body — the generic message above is all we get.
    }
    // Passing a bare string here would make HttpException#getResponse()
    // return that string verbatim (Nest only wraps it into
    // { statusCode, message } for a string constructor arg on its own
    // built-in subclasses like BadRequestException, not on the base
    // HttpException) — AllExceptionsFilter ships that raw string as the
    // JSON body, and the admin's apiFetch() (which reads `body?.message`)
    // silently falls back to "Request failed (N)". An explicit object body
    // is what actually gets the real message to the merchant.
    throw new HttpException(
      { statusCode: res.status, message: `${message}${detail}` },
      res.status,
    );
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// The exact JSON sent to POST /deliveries/fare: account_id a string,
// coordinates JSON numbers. Pure for the same reason as the dispatch body.
export function buildFareBody(params: DeliveryQuoteParams) {
  return {
    account_id: params.credentials.accountId,
    pickup: {
      latitude: params.pickup.latitude,
      longitude: params.pickup.longitude,
    },
    delivery: {
      latitude: params.delivery.latitude,
      longitude: params.delivery.longitude,
    },
  };
}

// The exact JSON sent to POST /deliveries, kept pure so a test can assert the
// type of every field (Slider validates strictly: a numeric order_id was
// answered with a 422 "The order id field must be a string").
// Types: ids and display refs are strings, coordinates and money are JSON
// numbers, schedule_at is an ISO-8601 string. Optional fields are OMITTED
// rather than sent as null (undefined is dropped by JSON.stringify): a
// validator that is not told a field is nullable rejects a literal null.
// INFERRED from Slider's error style (no public schema in the repo); the
// order_id rule is the one VERIFIED from a real production 422.
export function buildCreateDeliveryBody(params: CreateDeliveryParams) {
  return {
    order_id: params.orderId,
    account_id: params.credentials.accountId,
    display_order_id: params.displayOrderId,
    vehicle_type: params.vehicleType,
    schedule_at: params.scheduleAt ?? undefined,
    driver_tip: params.driverTip,
    pickup: {
      address: params.pickup.address,
      latitude: params.pickup.latitude,
      longitude: params.pickup.longitude,
      directions: params.pickup.directions,
      contact_number: params.pickup.contactNumber,
    },
    dropoff: {
      address: params.dropoff.address,
      latitude: params.dropoff.latitude,
      longitude: params.dropoff.longitude,
      directions: params.dropoff.directions,
      contact_number: params.dropoff.contactNumber,
    },
    payment_on_delivery: params.paymentOnDelivery
      ? {
          type: params.paymentOnDelivery.type,
          amount: params.paymentOnDelivery.amount,
        }
      : undefined,
  };
}

@Injectable()
export class SliderDeliveryProvider implements DeliveryProvider {
  readonly name = 'slider';

  async getQuote(params: DeliveryQuoteParams): Promise<DeliveryQuote> {
    const data = await sliderFetch<SliderFareResponse>(
      `${params.credentials.baseUrl}/deliveries/fare`,
      {
        method: 'POST',
        body: JSON.stringify(buildFareBody(params)),
      },
      params.credentials.apiKey,
    );
    return {
      distanceKm: data.distance_km,
      durationMinutes: data.duration_minutes,
      vehicles: data.vehicles.map((v) => ({
        vehicleType: v.vehicle_type,
        deliveryFee: v.delivery_fee,
        isAvailable: v.is_available,
        unavailableReason: v.unavailable_reason,
      })),
    };
  }

  async createDelivery(params: CreateDeliveryParams): Promise<CreatedDelivery> {
    const data = await sliderFetch<SliderCreateResponse>(
      `${params.credentials.baseUrl}/deliveries`,
      {
        method: 'POST',
        body: JSON.stringify(buildCreateDeliveryBody(params)),
      },
      params.credentials.apiKey,
    );
    return {
      orderNumber: data.order_number,
      status: data.status,
      fee: data.fare,
      currency: data.currency,
      distanceKm: data.distance_km,
      trackingUrl: data.tracking_url,
      createdAt: data.created_at,
    };
  }

  // GET /deliveries/{order_number}: the polling fallback (SliderPollService)
  // and the tracking popup's refresh read a delivery's status with it. Never
  // changes anything at Slider.
  async getStatus(
    orderNumber: number,
    credentials: DeliveryProviderCredentials,
  ): Promise<DeliveryStatus> {
    const data = await sliderFetch<SliderStatusResponse>(
      `${credentials.baseUrl}/deliveries/${orderNumber}`,
      { method: 'GET' },
      credentials.apiKey,
      // A read: a timeout just means "ask again later" (the poller backs off).
      10_000,
    );
    return {
      orderNumber: data.order_number,
      status: data.status,
      trackingUrl: data.tracking_url,
      driver: data.driver
        ? {
            name: data.driver.name,
            phoneNumber: data.driver.phone_number,
            latitude: data.driver.latitude,
            longitude: data.driver.longitude,
            vehicle: data.driver.vehicle,
          }
        : null,
    };
  }

  async cancelDelivery(
    orderNumber: number,
    credentials: DeliveryProviderCredentials,
  ): Promise<void> {
    await sliderFetch<void>(
      `${credentials.baseUrl}/deliveries/${orderNumber}`,
      { method: 'DELETE' },
      credentials.apiKey,
    );
  }
}
