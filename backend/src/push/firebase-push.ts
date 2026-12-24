import { createSign } from 'node:crypto';
import { outboundFetch } from '../common/outbound-guard';
import type { FirebaseSender } from './app-keys';
import type { PushMessage } from './push.service';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TIMEOUT_MS = 10_000;

// 'gone' = that app no longer exists there (removed, or its address changed).
export type Delivery = 'sent' | 'gone' | 'failed';

let pass: { key: string; token: string; until: number } | null = null;

const part = (v: object) =>
  Buffer.from(JSON.stringify(v)).toString('base64url');

// Google gives a pass for an hour in exchange for a note signed with our key.
async function accessToken(s: FirebaseSender): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (pass?.key === s.privateKey && pass.until > now) return pass.token;
  const note = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: s.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 })}`;
  const signature = createSign('RSA-SHA256')
    .update(note)
    .sign(s.privateKey, 'base64url');
  const res = await outboundFetch('firebase')(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${note}.${signature}`,
    }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Google refused the key (${res.status})`);
  const body = (await res.json()) as {
    access_token: string;
    expires_in: number;
  };
  pass = {
    key: s.privateKey,
    token: body.access_token,
    until: now + Math.max(60, body.expires_in - 300),
  };
  return pass.token;
}

// A message the app itself turns into the alert (mobile/shell-plugin, AlertService):
// that is what lets it ring through its own loud channel and leave a repeat out.
export async function sendToAndroid(
  s: FirebaseSender,
  address: string,
  message: PushMessage,
): Promise<Delivery> {
  for (let attempt = 1; ; attempt++) {
    const res = await outboundFetch('firebase')(
      `https://fcm.googleapis.com/v1/projects/${s.projectId}/messages:send`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${await accessToken(s)}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            fid: address,
            data: {
              id: message.id,
              title: message.title,
              body: message.body,
              url: message.url,
              tag: message.tag,
              topic: message.topic,
              ttl: String(message.ttlSeconds),
              ...(message.quiet ? { quiet: '1' } : {}),
            },
            android: { priority: 'HIGH', ttl: `${message.ttlSeconds}s` },
          },
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (res.ok) return 'sent';
    if (res.status === 401 && attempt === 1) {
      pass = null;
      continue;
    }
    const answer = (await res.json().catch(() => null)) as {
      error?: { details?: { errorCode?: string }[] };
    } | null;
    const code = answer?.error?.details?.find((d) => d.errorCode)?.errorCode;
    // Anything else (a wrong project, a quota) is ours to fix, not the phone's.
    if (code === 'UNREGISTERED' || code === 'SENDER_ID_MISMATCH') return 'gone';
    throw new PushRefused(res.status);
  }
}

export class PushRefused extends Error {
  constructor(readonly status: number) {
    super(`refused with ${status}`);
    this.name = 'PushRefused';
  }
}

export const forgetFirebasePass = () => {
  pass = null;
};
