import Anthropic from '@anthropic-ai/sdk';
import { anthropicClient } from '../scan/extractors/anthropic-client';
import { scanAiConfig } from '../scan/extractors/scan-ai-config';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { createHmac } from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { decrypt, encrypt } from '../common/crypto';
import { sanitizeCredentialValue } from '../common/credential-sanitize';
import { createLogger } from '../common/logging/logger';
import { MfaStore } from '../two-factor/mfa-store';
import { PlatformAuditLogService } from '../platform-admin/platform-audit-log.service';
import { MetaWhatsAppProvider } from '../whatsapp/providers/meta-whatsapp.provider';
import { MetaGraphError } from '../whatsapp/meta-graph-error';
import {
  EDITABLE_PLATFORM_KEYS,
  SERVER_ONLY_KEYS,
  editableKey,
  type EditablePlatformKey,
} from './platform-config.registry';
import {
  platformEnv,
  platformEnvSource,
  platformWhatsAppConfigured,
  replacePlatformValues,
} from './platform-config.store';
import { outboundFetch } from '../common/outbound-guard';

const logger = createLogger('PlatformConfigService');

export const PLATFORM_CONFIG_REFRESH_MS = 60_000;

export interface PlatformKeyStatus {
  name: string;
  group: string;
  description: string;
  editable: boolean;
  secret: boolean;
  // 'platform' = Configured via Platform settings, 'env' = via server .env,
  // 'none' = not configured, 'frontend' = a build-time frontend value this
  // process cannot see.
  source: 'platform' | 'env' | 'none' | 'frontend';
  updatedAt: string | null;
  updatedBy: string | null;
  test: 'whatsapp' | 'resend' | 'resend_domains' | 'anthropic' | null;
}

export type PlatformKeyTestResult =
  | { ok: true; message: string }
  | { ok: false; reason: string; message: string };

// Short fingerprint of a value for the audit log: HMAC keyed by the credential
// encryption key, first 8 hex characters. Proves "this changed" without letting
// anyone holding the audit log test a guess offline.
export function valueFingerprint(value: string | null): string | null {
  if (value === null) return null;
  const key = process.env.CREDENTIAL_ENCRYPTION_KEY ?? '';
  return createHmac('sha256', key)
    .update(`platform-setting-fingerprint:${value}`)
    .digest('hex')
    .slice(0, 8);
}

// Requital's own billing and the shops' payments must never share a Stripe account.
const STRIPE_PAIRS: Record<string, string> = {
  BILLING_STRIPE_SECRET_KEY: 'STRIPE_SECRET_KEY',
  STRIPE_SECRET_KEY: 'BILLING_STRIPE_SECRET_KEY',
  BILLING_STRIPE_WEBHOOK_SECRET: 'STRIPE_WEBHOOK_SECRET',
  STRIPE_WEBHOOK_SECRET: 'BILLING_STRIPE_WEBHOOK_SECRET',
};
function sameAsOtherStripe(name: string, value: string): string | null {
  const other = STRIPE_PAIRS[name];
  return other && platformEnv(other) === value
    ? `This is the same value as ${other}. Billing and shop payments need separate Stripe keys.`
    : null;
}

@Injectable()
export class PlatformConfigService implements OnModuleInit {
  private readonly mfa: MfaStore;
  private readonly meta = new MetaWhatsAppProvider();
  // Test connection makes real outbound calls; under NODE_ENV=test it answers
  // "could not reach" unless a spec turns this on and mocks fetch.
  allowNetworkInTests = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: PlatformAuditLogService,
  ) {
    this.mfa = new MfaStore(db, 'platform');
  }

  async onModuleInit(): Promise<void> {
    await this.reload();
  }

  // Picks up a change made by another process within a minute.
  @Interval(PLATFORM_CONFIG_REFRESH_MS)
  async refresh(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    await this.reload();
  }

  async reload(): Promise<void> {
    let rows: RowDataPacket[];
    try {
      rows = await this.db.query<RowDataPacket[]>(
        `SELECT name, valueEnc FROM platformsetting WHERE valueEnc IS NOT NULL`,
      );
    } catch (err) {
      // Table missing (migration not applied yet) or DB blip: keep what we have.
      logger.warn('platform settings could not be loaded', {
        error: err instanceof Error ? err.name : 'non-error',
      });
      return;
    }
    const values = new Map<string, string>();
    for (const r of rows) {
      const name = r.name as string;
      if (!editableKey(name)) continue;
      try {
        const v = sanitizeCredentialValue(decrypt(r.valueEnc as string));
        if (v) values.set(name, v);
      } catch {
        // Never log the value or the ciphertext; the name is enough to act on.
        logger.error('platform setting could not be decrypted', { name });
      }
    }
    replacePlatformValues(values);
  }

  async list(): Promise<{
    keys: PlatformKeyStatus[];
    merchantWhatsAppAlertsConfigured: boolean;
  }> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT s.name, s.updatedAt, a.name AS adminName, a.email AS adminEmail
         FROM platformsetting s LEFT JOIN platformadmin a ON a.id = s.updatedBy`,
    );
    const meta = new Map(rows.map((r) => [r.name as string, r]));
    const keys: PlatformKeyStatus[] = EDITABLE_PLATFORM_KEYS.map((k) => {
      const m = meta.get(k.name);
      return {
        name: k.name,
        group: k.group,
        description: k.description,
        editable: true,
        secret: k.secret,
        source: platformEnvSource(k.name),
        updatedAt: m ? (m.updatedAt as Date).toISOString() : null,
        updatedBy: m
          ? ((m.adminName as string | null) ??
            (m.adminEmail as string | null) ??
            'Unknown')
          : null,
        test: k.test ?? null,
      };
    });
    for (const k of SERVER_ONLY_KEYS) {
      keys.push({
        name: k.name,
        group: k.group,
        description: k.description,
        editable: false,
        secret: true,
        source: !k.backendVisible
          ? 'frontend'
          : process.env[k.name]
            ? 'env'
            : 'none',
        updatedAt: null,
        updatedBy: null,
        test: null,
      });
    }
    return {
      keys,
      merchantWhatsAppAlertsConfigured: platformWhatsAppConfigured(),
    };
  }

  private requireEditable(name: string): EditablePlatformKey {
    const key = editableKey(name);
    if (key) return key;
    if (SERVER_ONLY_KEYS.some((k) => k.name === name)) {
      throw new ForbiddenException(
        'This key can only be set on the server, not here.',
      );
    }
    throw new NotFoundException('Unknown key');
  }

  // Step-up: a fresh TOTP or recovery code for the acting admin. An admin with
  // no two-factor cannot change platform keys at all.
  private async stepUp(adminId: number, code: string): Promise<void> {
    if (!(await this.mfa.isEnrolled(adminId))) {
      throw new ForbiddenException(
        'Turn on two-factor authentication (Platform > Security) before changing platform keys.',
      );
    }
    try {
      await this.mfa.verify(adminId, code ?? '', Date.now());
    } catch (err) {
      // A wrong code is a form error (400), not a lost session: a 401 here
      // would sign the admin out of the platform UI. A lock (429) passes on.
      if (err instanceof UnauthorizedException) {
        const message =
          'That code is not right. Enter the current code from your authenticator app, or a recovery code.';
        throw new BadRequestException({
          statusCode: 400,
          message,
          fieldErrors: { code: message },
        });
      }
      throw err;
    }
  }

  async set(
    adminId: number,
    name: string,
    rawValue: string,
    code: string,
  ): Promise<{ success: true }> {
    const key = this.requireEditable(name);
    const value = sanitizeCredentialValue(
      typeof rawValue === 'string' ? rawValue : '',
    );
    const problem = key.validate(value) ?? sameAsOtherStripe(name, value);
    if (problem) {
      throw new BadRequestException({
        statusCode: 400,
        message: problem,
        fieldErrors: { value: problem },
      });
    }
    await this.stepUp(adminId, code);
    const now = new Date();
    await this.db.transaction(async (conn) => {
      const [old] = await conn.query<RowDataPacket[]>(
        `SELECT valueEnc FROM platformsetting WHERE name = ? FOR UPDATE`,
        [name],
      );
      const oldValue = readOld(old[0]?.valueEnc as string | null | undefined);
      await conn.query(
        `INSERT INTO platformsetting (name, valueEnc, updatedAt, updatedBy)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE valueEnc = VALUES(valueEnc), updatedAt = VALUES(updatedAt), updatedBy = VALUES(updatedBy)`,
        [name, encrypt(value), now, adminId],
      );
      await this.audit.log(
        adminId,
        'platform.setting_replaced',
        null,
        {
          key: name,
          oldFingerprint: valueFingerprint(oldValue),
          newFingerprint: valueFingerprint(value),
        },
        conn,
      );
    });
    await this.reload();
    return { success: true };
  }

  async clear(
    adminId: number,
    name: string,
    code: string,
  ): Promise<{ success: true }> {
    this.requireEditable(name);
    await this.stepUp(adminId, code);
    const now = new Date();
    await this.db.transaction(async (conn) => {
      const [old] = await conn.query<RowDataPacket[]>(
        `SELECT valueEnc FROM platformsetting WHERE name = ? FOR UPDATE`,
        [name],
      );
      if (!old[0]?.valueEnc) {
        throw new ConflictException('There is no platform value to clear.');
      }
      const oldValue = readOld(old[0].valueEnc as string);
      await conn.query(
        `UPDATE platformsetting SET valueEnc = NULL, updatedAt = ?, updatedBy = ? WHERE name = ?`,
        [now, adminId, name],
      );
      await this.audit.log(
        adminId,
        'platform.setting_cleared',
        null,
        {
          key: name,
          oldFingerprint: valueFingerprint(oldValue),
          newFingerprint: null,
        },
        conn,
      );
    });
    await this.reload();
    return { success: true };
  }

  // Harmless read-only checks with the EFFECTIVE value. Never returns a value.
  async test(name: string): Promise<PlatformKeyTestResult> {
    const key = this.requireEditable(name);
    if (!key.test) {
      return {
        ok: false,
        reason: 'no_test',
        message: 'No test is available for this key.',
      };
    }
    if (process.env.NODE_ENV === 'test' && !this.allowNetworkInTests) {
      return networkFailure();
    }
    if (key.test === 'whatsapp') return this.testWhatsApp();
    if (key.test === 'anthropic') return this.testAnthropic();
    return this.testResend(
      key.test === 'resend' ? 'RESEND_API_KEY' : 'RESEND_DOMAINS_API_KEY',
    );
  }

  private async testWhatsApp(): Promise<PlatformKeyTestResult> {
    const phoneNumberId = platformEnv('PLATFORM_WHATSAPP_PHONE_NUMBER_ID');
    const accessToken = platformEnv('PLATFORM_WHATSAPP_ACCESS_TOKEN');
    if (!phoneNumberId || !accessToken) {
      return {
        ok: false,
        reason: 'not_configured',
        message: 'Set both the Phone Number ID and the access token first.',
      };
    }
    try {
      const info = await this.meta.describePhoneNumber({
        phoneNumberId,
        accessToken,
      });
      const who = [info.verifiedName, info.displayPhoneNumber]
        .filter(Boolean)
        .join(', ');
      return { ok: true, message: who ? `Connected: ${who}.` : 'Connected.' };
    } catch (err) {
      if (err instanceof MetaGraphError) {
        return {
          ok: false,
          reason: err.friendly.reason,
          message: err.friendly.message,
        };
      }
      return networkFailure();
    }
  }

  // GET /v1/models/{model}: free, reads nothing of ours, and proves both the
  // key and that the configured model id exists for it.
  private async testAnthropic(): Promise<PlatformKeyTestResult> {
    const cfg = scanAiConfig();
    if (!cfg.apiKey) {
      return { ok: false, reason: 'not_configured', message: 'Set the key first.' };
    }
    try {
      const model = await anthropicClient(cfg.apiKey).models.retrieve(cfg.model);
      return {
        ok: true,
        message: `Anthropic accepted the key. Model ${model.id} is available.`,
      };
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
        return { ok: false, reason: 'rejected', message: 'Anthropic rejected the key.' };
      }
      if (err instanceof Anthropic.NotFoundError) {
        return {
          ok: false,
          reason: 'model_not_found',
          message: `The key works, but model ${cfg.model} was not found. Check SCAN_AI_MODEL.`,
        };
      }
      if (err instanceof Anthropic.APIError && typeof err.status === 'number') {
        return {
          ok: false,
          reason: 'rejected',
          message: `Anthropic answered with HTTP ${err.status}.`,
        };
      }
      return networkFailure();
    }
  }

  // GET /domains is a read; a sending-only key answers 401 restricted_api_key,
  // which still proves the key is real.
  private async testResend(
    name: 'RESEND_API_KEY' | 'RESEND_DOMAINS_API_KEY',
  ): Promise<PlatformKeyTestResult> {
    const apiKey = platformEnv(name);
    if (!apiKey || apiKey === 'test') {
      return {
        ok: false,
        reason: 'not_configured',
        message: 'Set the key first.',
      };
    }
    try {
      const res = await outboundFetch('email')('https://api.resend.com/domains', {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return { ok: true, message: 'Resend accepted the key.' };
      let errName = '';
      try {
        const parsed = (await res.json()) as { name?: unknown };
        if (typeof parsed.name === 'string') errName = parsed.name;
      } catch {
        /* not JSON */
      }
      if (errName === 'restricted_api_key') {
        return name === 'RESEND_API_KEY'
          ? {
              ok: true,
              message: 'Resend accepted the key (sending access only).',
            }
          : {
              ok: false,
              reason: 'restricted',
              message:
                'This key can only send email. Managing domains needs a full-access key.',
            };
      }
      return {
        ok: false,
        reason: 'rejected',
        message: `Resend rejected the key (HTTP ${res.status}).`,
      };
    } catch {
      return networkFailure();
    }
  }
}

function readOld(valueEnc: string | null | undefined): string | null {
  if (!valueEnc) return null;
  try {
    return decrypt(valueEnc);
  } catch {
    return null;
  }
}

function networkFailure(): PlatformKeyTestResult {
  return {
    ok: false,
    reason: 'network',
    message: 'Could not reach the provider. Try again in a moment.',
  };
}
