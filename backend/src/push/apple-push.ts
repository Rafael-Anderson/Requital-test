import { createSign } from 'node:crypto';
import { connect } from 'node:http2';
import { assertOutboundAllowed } from '../common/outbound-guard';
import { APP_ID, type AppleSender } from './app-keys';
import { PushRefused, type Delivery } from './firebase-push';
import type { PushMessage } from './push.service';

const TIMEOUT_MS = 10_000;
const LIVE = 'https://api.push.apple.com';
// Apps started from Xcode have their address on Apple's test service.
const TEST = 'https://api.sandbox.push.apple.com';

export interface AppleRequest {
  origin: string;
  path: string;
  headers: Record<string, string>;
  body: string;
}
export interface AppleAnswer {
  status: number;
  reason: string | null;
}

// Apple only speaks HTTP/2, which fetch does not. The one place that opens that
// connection; a test replaces it.
export const applePipe = {
  send(req: AppleRequest): Promise<AppleAnswer> {
    assertOutboundAllowed('apple_push', req.origin);
    return new Promise((done, fail) => {
      const session = connect(req.origin);
      const stop = (error: Error) => {
        session.destroy();
        fail(error);
      };
      session.on('error', stop);
      const stream = session.request({
        ':method': 'POST',
        ':path': req.path,
        ...req.headers,
      });
      stream.setTimeout(TIMEOUT_MS, () => stop(new Error('no answer')));
      let status = 0;
      let text = '';
      stream.on('response', (h) => (status = Number(h[':status'])));
      stream.setEncoding('utf8');
      stream.on('data', (chunk: string) => (text += chunk));
      stream.on('error', stop);
      stream.on('end', () => {
        session.close();
        let reason: string | null = null;
        try {
          reason = (JSON.parse(text) as { reason?: string }).reason ?? null;
        } catch {
          // An accepted message has no body.
        }
        done({ status, reason });
      });
      stream.end(req.body);
    });
  },
};

let pass: { key: string; token: string; until: number } | null = null;

// Apple wants one pass used for between 20 and 60 minutes.
function token(s: AppleSender): string {
  const now = Math.floor(Date.now() / 1000);
  if (pass?.key === s.privateKey && pass.until > now) return pass.token;
  const part = (v: object) =>
    Buffer.from(JSON.stringify(v)).toString('base64url');
  const note = `${part({ alg: 'ES256', kid: s.keyId })}.${part({ iss: s.teamId, iat: now })}`;
  const signature = createSign('SHA256')
    .update(note)
    .sign({ key: s.privateKey, dsaEncoding: 'ieee-p1363' }, 'base64url');
  pass = {
    key: s.privateKey,
    token: `${note}.${signature}`,
    until: now + 45 * 60,
  };
  return pass.token;
}

export async function sendToIPhone(
  s: AppleSender,
  address: { token: string; test?: boolean },
  message: PushMessage,
): Promise<Delivery> {
  const answer = await applePipe.send({
    origin: address.test ? TEST : LIVE,
    path: `/3/device/${address.token}`,
    headers: {
      authorization: `bearer ${token(s)}`,
      'apns-topic': APP_ID,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(
        Math.floor(Date.now() / 1000) + message.ttlSeconds,
      ),
      // A newer message about the same order takes the older one's place.
      'apns-collapse-id': message.tag,
    },
    body: JSON.stringify({
      aps: {
        alert: { title: message.title, body: message.body },
        sound: message.quiet ? 'default' : 'ring.wav',
        'interruption-level': message.quiet ? 'active' : 'time-sensitive',
        'thread-id': message.tag,
      },
      url: message.url,
      id: message.id,
    }),
  });
  if (answer.status === 200) return 'sent';
  if (
    answer.status === 410 ||
    answer.reason === 'BadDeviceToken' ||
    answer.reason === 'DeviceTokenNotForTopic'
  )
    return 'gone';
  if (answer.reason === 'ExpiredProviderToken') pass = null;
  throw new PushRefused(answer.status);
}
