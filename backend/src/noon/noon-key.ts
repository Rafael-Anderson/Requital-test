import { createPrivateKey, randomUUID, sign } from 'crypto';

// A noon service-account key file (the downloaded .json): key_id, private_key
// (PEM, RSA) and project_code. Anything else in the file is ignored and never
// stored separately.
export interface NoonKeyFile {
  keyId: string;
  privateKey: string;
  projectCode: string | null;
}

export class NoonKeyError extends Error {}

// Parses and checks the file. Errors never echo the file's content.
export function parseNoonKeyFile(raw: string): NoonKeyFile {
  if (typeof raw !== 'string' || raw.length > 20_000) {
    throw new NoonKeyError('This is not a noon key file.');
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new NoonKeyError('This is not a noon key file (not valid JSON).');
  }
  if (!data || typeof data !== 'object')
    throw new NoonKeyError('This is not a noon key file.');
  const o = data as Record<string, unknown>;
  const keyId = typeof o.key_id === 'string' ? o.key_id.trim() : '';
  const privateKey = typeof o.private_key === 'string' ? o.private_key : '';
  const projectCode =
    typeof o.project_code === 'string' && o.project_code.trim()
      ? o.project_code.trim()
      : null;
  if (!keyId || !/^[A-Za-z0-9._:-]{4,128}$/.test(keyId)) {
    throw new NoonKeyError('The key file has no usable key_id.');
  }
  try {
    const k = createPrivateKey(privateKey);
    if (k.asymmetricKeyType !== 'rsa') throw new Error('not rsa');
  } catch {
    throw new NoonKeyError('The key file has no usable RSA private_key.');
  }
  if (projectCode && !/^[A-Za-z0-9_-]{1,64}$/.test(projectCode)) {
    throw new NoonKeyError('The key file has an unexpected project_code.');
  }
  return { keyId, privateKey, projectCode };
}

export function keyIdLast4(keyId: string): string {
  return keyId.slice(-4);
}

const b64url = (b: Buffer) => b.toString('base64url');

// RS256 JWT for POST /identity/public/v1/api/login: sub = key_id, iat in whole
// seconds (noon rejects more than 5 minutes of skew), jti a fresh UUID.
export function buildLoginJwt(key: NoonKeyFile, nowMs = Date.now()): string {
  const header = b64url(
    Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })),
  );
  const payload = b64url(
    Buffer.from(
      JSON.stringify({
        sub: key.keyId,
        iat: Math.floor(nowMs / 1000),
        jti: randomUUID(),
      }),
    ),
  );
  const signature = sign(
    'RSA-SHA256',
    Buffer.from(`${header}.${payload}`),
    key.privateKey,
  );
  return `${header}.${payload}.${b64url(signature)}`;
}
