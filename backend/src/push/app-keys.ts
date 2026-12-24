import { createPrivateKey } from 'node:crypto';
import { platformEnv } from '../platform-config/platform-config.store';

// The phone app's own identity, the same on both platforms (mobile/).
export const APP_ID = 'io.requital.app';

// The keys for alerts in the phone app: Google's (Firebase) for Android, Apple's
// for iPhone. Each is a whole file pasted into Platform admin > Settings >
// Environment variables. Reading one never throws: null = not set up.

export interface FirebaseSender {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}
// What the Android app needs to ask Google for its address. Not a secret: Google
// ships the same values inside every Android app that uses Firebase.
export interface FirebaseClient {
  projectId: string;
  appId: string;
  apiKey: string;
  senderId: string;
}

type Json = Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
function json(value: string | undefined): Json | null {
  try {
    const v: unknown = JSON.parse(value ?? '');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
  } catch {
    return null;
  }
}
function isKey(pem: string, type: 'rsa' | 'ec'): boolean {
  try {
    return createPrivateKey(pem).asymmetricKeyType === type;
  } catch {
    return false;
  }
}

export function readFirebaseSender(
  value: string | undefined,
): FirebaseSender | null {
  const file = json(value);
  const projectId = text(file?.project_id);
  const clientEmail = text(file?.client_email);
  const privateKey = text(file?.private_key);
  if (!projectId || !clientEmail || !privateKey) return null;
  // The id becomes part of the address the messages go to.
  if (!/^[a-z0-9-]{4,40}$/.test(projectId) || !isKey(privateKey, 'rsa'))
    return null;
  return { projectId, clientEmail, privateKey };
}

export function readFirebaseClient(
  value: string | undefined,
): FirebaseClient | null {
  const file = json(value);
  const project = file?.project_info as Json | undefined;
  const clients = Array.isArray(file?.client) ? (file.client as Json[]) : [];
  const ours = clients.find((c) => {
    const info = c?.client_info as Json | undefined;
    const android = info?.android_client_info as Json | undefined;
    return android?.package_name === APP_ID;
  });
  const keys = Array.isArray(ours?.api_key) ? (ours.api_key as Json[]) : [];
  const out = {
    projectId: text(project?.project_id),
    senderId: text(project?.project_number),
    appId: text((ours?.client_info as Json | undefined)?.mobilesdk_app_id),
    apiKey: text(keys[0]?.current_key),
  };
  return out.projectId && out.senderId && out.appId && out.apiKey
    ? (out as FirebaseClient)
    : null;
}

// Apple's .p8 file. A one-line field drops the line breaks, so they are put back.
export function readApplePrivateKey(value: string | undefined): string | null {
  const body = (value ?? '')
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]{100,400}$/.test(body)) return null;
  const pem = `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
  return isKey(pem, 'ec') ? pem : null;
}

export const APPLE_ID_RE = /^[A-Z0-9]{10}$/;

export interface AppleSender {
  privateKey: string;
  keyId: string;
  teamId: string;
}

// Both halves have to name the same project, or Google refuses every message.
export function firebase(): {
  sender: FirebaseSender;
  client: FirebaseClient;
} | null {
  const sender = readFirebaseSender(platformEnv('FIREBASE_SERVICE_ACCOUNT'));
  const client = readFirebaseClient(platformEnv('FIREBASE_ANDROID_CONFIG'));
  return sender && client && sender.projectId === client.projectId
    ? { sender, client }
    : null;
}

export function apple(): AppleSender | null {
  const privateKey = readApplePrivateKey(platformEnv('APPLE_PUSH_KEY'));
  const keyId = platformEnv('APPLE_PUSH_KEY_ID');
  const teamId = platformEnv('APPLE_TEAM_ID');
  return privateKey &&
    keyId &&
    teamId &&
    APPLE_ID_RE.test(keyId) &&
    APPLE_ID_RE.test(teamId)
    ? { privateKey, keyId, teamId }
    : null;
}
