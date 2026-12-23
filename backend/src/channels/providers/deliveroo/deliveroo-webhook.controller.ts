import {
  Controller,
  HttpCode,
  Param,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../../../auth/decorators/public.decorator';
import { createLogger } from '../../../common/logging/logger';
import {
  ChannelIngestionService,
  ChannelWebhookRejectedException,
} from '../../channel-ingestion.service';
import {
  DELIVEROO_PROVIDER,
  GUID_RE as ORDER_GUID_RE,
} from './deliveroo-channel.provider';
import {
  isDeliverooEnv,
  webhookSecretsFor,
  type DeliverooEnv,
} from './deliveroo-environment';
import { signingHeaderProblem } from './deliveroo-retail';
import { DeliverooWebhookLogService } from './deliveroo-webhook-log.service';
import { DeliverooRetailService } from './deliveroo-retail.service';

const logger = createLogger('DeliverooWebhook');

// Body cap for these routes: the Express JSON parser already answers 413 above
// 100 KB before a handler runs; the explicit check keeps the cap even if that
// default is ever raised. An order bigger than this is still picked up by the
// polling fallback (Get Orders has no such limit).
export const DELIVEROO_MAX_BODY_BYTES = 100 * 1024;
// Per source IP, never per connection or location (those come from the
// unauthenticated body). 240/min is well above real traffic and still bounds a
// forged-delivery flood. INFERRED sizing; Deliveroo's egress IPs are not
// published.
export const DELIVEROO_WEBHOOK_LIMIT = 240;

function rawOf(req: RawBodyRequest<Request>): Buffer {
  const raw = req.rawBody;
  if (!Buffer.isBuffer(raw) || raw.length === 0) {
    throw new ChannelWebhookRejectedException('empty_body');
  }
  if (raw.length > DELIVEROO_MAX_BODY_BYTES)
    throw new ChannelWebhookRejectedException('too_big');
  return raw;
}

function envOf(v: string): DeliverooEnv {
  if (!isDeliverooEnv(v))
    throw new ChannelWebhookRejectedException('unknown_environment');
  return v;
}

// The unauthenticated Deliveroo entry points. One URL per environment and event
// type, which is what the Developer Portal asks for:
//   /channels/deliveroo/<sandbox|production>/picking    Picking API order events
//   /channels/deliveroo/<sandbox|production>/orders     Orders API order events
//   /channels/deliveroo/<sandbox|production>/riders     rider status events
//   /channels/deliveroo/<sandbox|production>/menu       menu events
//   /channels/deliveroo/<sandbox|production>/catalogue  Catalogue API events
// Order events go through ChannelIngestionService.receive(): route by the
// location id, refuse unless the shop's own Deliveroo environment is the one in
// the URL (admitWebhook), verify the HMAC over the RAW bytes with that
// environment's webhook secret, and only then write the durable inbox row.
// Rider / menu / catalogue events carry no location id: the HMAC is verified
// first, then they are stored once and applied after the response. Every
// refusal is the same 401; success is a bare 200, new or duplicate. Both are
// recorded (DeliverooWebhookLogService): accepted ones here, refused ones by the
// global exception filter, which also sees what never reaches a handler.
@Public()
@Controller('channels/deliveroo')
export class DeliverooWebhookController {
  constructor(
    private readonly ingestion: ChannelIngestionService,
    private readonly retail: DeliverooRetailService,
    private readonly calls: DeliverooWebhookLogService,
  ) {}

  // Before the environment split: kept so a URL already saved in the sandbox
  // portal keeps working. Same as /sandbox/orders.
  @Post('webhook')
  @HttpCode(200)
  @Throttle({ default: { limit: DELIVEROO_WEBHOOK_LIMIT, ttl: 60_000 } })
  async receive(@Req() req: RawBodyRequest<Request>) {
    return this.orderEvent('sandbox', req);
  }

  @Post(':env/picking')
  @HttpCode(200)
  @Throttle({ default: { limit: DELIVEROO_WEBHOOK_LIMIT, ttl: 60_000 } })
  async picking(
    @Param('env') env: string,
    @Req() req: RawBodyRequest<Request>,
  ) {
    return this.orderEvent(envOf(env), req);
  }

  @Post(':env/orders')
  @HttpCode(200)
  @Throttle({ default: { limit: DELIVEROO_WEBHOOK_LIMIT, ttl: 60_000 } })
  async orders(@Param('env') env: string, @Req() req: RawBodyRequest<Request>) {
    return this.orderEvent(envOf(env), req);
  }

  @Post(':env/riders')
  @HttpCode(200)
  @Throttle({ default: { limit: DELIVEROO_WEBHOOK_LIMIT, ttl: 60_000 } })
  async riders(@Param('env') env: string, @Req() req: RawBodyRequest<Request>) {
    return this.platformEvent(envOf(env), 'riders', req);
  }

  @Post(':env/menu')
  @HttpCode(200)
  @Throttle({ default: { limit: DELIVEROO_WEBHOOK_LIMIT, ttl: 60_000 } })
  async menu(@Param('env') env: string, @Req() req: RawBodyRequest<Request>) {
    return this.platformEvent(envOf(env), 'menu', req);
  }

  @Post(':env/catalogue')
  @HttpCode(200)
  @Throttle({ default: { limit: DELIVEROO_WEBHOOK_LIMIT, ttl: 60_000 } })
  async catalogue(
    @Param('env') env: string,
    @Req() req: RawBodyRequest<Request>,
  ) {
    return this.platformEvent(envOf(env), 'catalogue', req);
  }

  private async orderEvent(env: DeliverooEnv, req: RawBodyRequest<Request>) {
    const raw = rawOf(req);
    const problem = signingHeaderProblem(req.headers, ORDER_GUID_RE);
    if (problem) throw new ChannelWebhookRejectedException(problem);
    const res = await this.ingestion.receive({
      provider: DELIVEROO_PROVIDER,
      rawBody: raw,
      headers: req.headers,
      context: { environment: env },
    });
    this.calls.accepted(
      req,
      res.platformSecretIndex === null
        ? 'location'
        : (webhookSecretsFor(env)[res.platformSecretIndex]?.label ?? null),
    );
    // After the response: the Deliveroo item ids for this order, and the
    // start-picking call for a newly placed retail order.
    setImmediate(() => {
      this.retail
        .recordPickingEvent(res.connectionId, env, raw)
        .catch((err: unknown) =>
          logger.error('deliveroo order record failed', {
            connectionId: res.connectionId,
            error: err instanceof Error ? err.name : 'unknown',
          }),
        );
    });
    return { received: true };
  }

  private async platformEvent(
    env: DeliverooEnv,
    kind: 'riders' | 'menu' | 'catalogue',
    req: RawBodyRequest<Request>,
  ) {
    const raw = rawOf(req);
    const res = await this.retail.receiveEvent(env, kind, raw, req.headers);
    this.calls.accepted(req, res.secretLabel);
    if (res.id !== null) {
      const id = res.id;
      setImmediate(() => {
        this.retail.processEvent(id).catch((err: unknown) =>
          logger.error('deliveroo event processing failed', {
            id,
            error: err instanceof Error ? err.name : 'unknown',
          }),
        );
      });
    }
    return { received: true };
  }
}
